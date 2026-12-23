import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/signature-import')
BASE='http://localhost:8080'
SLUG='e2e_scan_'+str(int(time.time()))
NAME='E2E签名存储演练大学 '+SLUG
report={'school_slug':SLUG,'timings_ms':{},'checks':[],'http_errors':[],'page_errors':[], 'phase':'flow'}

def csv_file(name, rows):
    path=ROOT/name
    with path.open('w',encoding='utf-8-sig',newline='') as f: csv.writer(f).writerows(rows)
    return str(path)

async def login(page, username,password):
    await page.goto(BASE+'/school/'+SLUG)
    await page.wait_for_function("()=>{const f=document.querySelector('form');return f && Object.keys(f).some(k=>k.startsWith('__reactProps') && typeof f[k].onSubmit==='function')}")
    await page.locator('#account').fill(username)
    await page.locator('#password').fill(password)
    await page.locator('button[type=submit]').click()

async def snap(page,name):
    await page.screenshot(path=str(ROOT/(name+'.png')))

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(headless=True)
        from lovable_playwright_defaults import signed_in_context
        context=await signed_in_context(browser)
        superpage=await context.new_page()
        await superpage.goto(BASE)
        await superpage.goto(BASE+'/super')
        await expect(superpage.get_by_role('heading',name='高校与管理员',exact=True)).to_be_visible()
        await superpage.get_by_label('学校名称',exact=True).fill(NAME)
        await superpage.get_by_label('标识（登录页地址，可留空自动生成）').fill(SLUG)
        await superpage.get_by_role('button',name='添加',exact=True).click()
        await expect(superpage.get_by_text('高校已添加',exact=True)).to_be_visible()
        judge_pages=[]
        admin_context=None
        try:
            await superpage.reload()
            await expect(superpage.get_by_role('heading',name='高校与管理员',exact=True)).to_be_visible()
            await superpage.get_by_role('button',name=re.compile(r'^管理员（')).click()
            await expect(superpage.locator('select').first).to_contain_text(NAME)
            await superpage.locator('select').first.select_option(label=NAME)
            await superpage.get_by_label('管理员姓名',exact=True).fill('阶段六演练管理员')
            await superpage.get_by_role('button',name='生成账号',exact=True).click()
            cred=superpage.locator('p').filter(has_text='请立即复制保存，仅显示一次')
            await expect(cred).to_be_visible(timeout=30000)
            text=await cred.inner_text()
            username=re.search('管理员「([^」]+)」',text).group(1)
            password=await cred.locator('span').inner_text()
            admin_context=await browser.new_context(viewport={'width':1280,'height':1800})
            page=await admin_context.new_page()
            async def record_candidate_error(response):
                if response.status>=400 and '/rpc/get_session_summary' in response.url:
                    report.setdefault('summary_errors',[]).append({'phase':report['phase'],'message':(await response.json()).get('message'),'page':page.url})
                if response.status>=400 and '/rest/v1/candidates' in response.url:
                    report['checks'].append('参评人请求异常')
            page.on('response',record_candidate_error)
            page.on('pageerror',lambda e: report['page_errors'].append(str(e)))
            page.on('response',lambda r: report['http_errors'].append({'path':r.url.split(BASE)[-1].split('?')[0],'status':r.status,'phase':report['phase']}) if r.status>=400 and r.url.startswith(BASE) else None)
            await login(page,username,password)
            await expect(page.get_by_role('heading', name='评审进度看板', exact=True)).to_be_visible()

            await page.goto(BASE+'/admin/judges')
            await expect(page.get_by_role('heading',name='评委管理',exact=True)).to_be_visible()
            judges=csv_file('judges.csv',[['姓名','工号','单位'],['张三','E2E001','测试学院'],['李四','E2E002','测试学院'],['王五','E2E003','测试学院']])
            await page.set_input_files('input[type=file]',judges)
            await expect(page.get_by_text('待导入 3 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 3 位评委，全部成功',exact=True)).to_be_visible(timeout=180000)
            await page.get_by_role('button',name='我已保存',exact=True).click()
            await expect(page.get_by_text('未绑定签名',exact=True)).to_have_count(3)
            await page.get_by_role('button',name='签到表签名管理',exact=True).click()
            dlg=page.get_by_role('dialog')
            await expect(dlg.get_by_role('heading',name='签到表签名核对',exact=True)).to_be_visible()
            await dlg.get_by_label('上传签到表',exact=True).set_input_files(str(ROOT/'attendance1.png'))
            await expect(dlg.get_by_label('本页人数（不含表头）',exact=True)).to_have_value('3')
            await dlg.get_by_role('button',name='识别并裁切本页签名',exact=True).click()
            await expect(dlg.get_by_test_id('signature-row-1-1')).to_be_visible(timeout=150000)
            await expect(dlg.get_by_test_id('signature-row-1-3').get_by_text('未检测到签名笔迹',exact=True)).to_be_visible()
            await expect(dlg.get_by_label('确认第1页第3行签名匹配',exact=True)).to_be_disabled()
            report['checks'].append('四列表格自动定位、3行裁切与空签名禁用')
            c1=dlg.get_by_label('第1页第1行评委账号',exact=True)
            c2=dlg.get_by_label('第1页第2行评委账号',exact=True)
            options=await c1.locator('option').all_text_contents()
            id1=await c1.locator('option').filter(has_text='张三').get_attribute('value')
            id2=await c1.locator('option').filter(has_text='李四').get_attribute('value')
            id3=await c1.locator('option').filter(has_text='王五').get_attribute('value')
            assert await c1.input_value()==id1, 'printed-name OCR did not propose 张三'
            assert await c2.input_value()==id2, 'printed-name OCR did not propose 李四'
            report['checks'].append('本地中文姓名识别并自动提议唯一账号匹配')
            await c2.select_option(id1)
            await dlg.get_by_label('确认第1页第1行签名匹配',exact=True).check()
            await dlg.get_by_label('确认第1页第2行签名匹配',exact=True).check()
            await expect(dlg.get_by_text('同一评委不能绑定两张签名，请取消重复行',exact=True)).to_be_visible()
            await expect(dlg.get_by_role('button',name='确认绑定已核对的 2 位评委',exact=True)).to_be_disabled()
            await c2.select_option(id2)
            await expect(dlg.get_by_label('确认第1页第2行签名匹配',exact=True)).not_to_be_checked()
            await dlg.get_by_label('确认第1页第2行签名匹配',exact=True).check()
            await dlg.screenshot(path=str(ROOT/'review.png'))
            await dlg.get_by_role('button',name='确认绑定已核对的 2 位评委',exact=True).click()
            await expect(page.get_by_text('已绑定 2 位评委签名',exact=True)).to_be_visible()
            await expect(dlg.get_by_role('heading',name='已绑定签名（2 人）',exact=True)).to_be_visible()
            await dlg.get_by_role('button',name='查看张三的签名',exact=True).click()
            await expect(dlg.get_by_role('img',name='已绑定的手写签名',exact=True)).to_be_visible()
            await dlg.get_by_role('button',name='关闭核对工作台',exact=True).click()
            await page.reload()
            await expect(page.get_by_text('签名已绑定',exact=True)).to_have_count(2)
            await page.get_by_role('button',name='签到表签名管理',exact=True).click()
            dlg=page.get_by_role('dialog')
            await dlg.get_by_label('上传签到表',exact=True).set_input_files(str(ROOT/'attendance.pdf'))
            await expect(dlg.get_by_label('签到表页码',exact=True)).to_contain_text('2 / 2')
            await dlg.get_by_label('签到表页码',exact=True).select_option('2')
            await expect(dlg.get_by_label('本页人数（不含表头）',exact=True)).to_have_value('3')
            await dlg.get_by_role('button',name='识别并裁切本页签名',exact=True).click()
            await expect(dlg.get_by_test_id('signature-row-2-3')).to_be_visible(timeout=150000)
            await expect(dlg.get_by_test_id('signature-row-2-1').get_by_text('未检测到签名笔迹',exact=True)).to_be_visible()
            await dlg.get_by_label('第2页第3行评委账号',exact=True).select_option(id3)
            await dlg.get_by_label('确认第2页第3行签名匹配',exact=True).check()
            await dlg.get_by_role('button',name='确认绑定已核对的 1 位评委',exact=True).click()
            await expect(page.get_by_text('已绑定 1 位评委签名',exact=True)).to_be_visible()
            await expect(dlg.get_by_role('heading',name='已绑定签名（3 人）',exact=True)).to_be_visible()
            report['checks'].append('PNG绑定与刷新持久化、多页PDF第二页裁切绑定')
            await dlg.get_by_role('button',name='查看李四的签名',exact=True).click()
            await expect(dlg.get_by_role('img',name='已绑定的手写签名',exact=True)).to_be_visible()
            await dlg.get_by_role('button',name='解除此签名绑定',exact=True).click()
            await expect(page.get_by_role('alertdialog')).to_be_visible()
            await page.get_by_role('alertdialog').get_by_role('button',name='解除绑定',exact=True).click()
            await expect(dlg.get_by_role('heading',name='已绑定签名（2 人）',exact=True)).to_be_visible()
            await dlg.get_by_role('button',name='关闭核对工作台',exact=True).click()
            await page.get_by_role('button',name='签到表签名管理',exact=True).click()
            dlg=page.get_by_role('dialog')
            await dlg.get_by_label('上传签到表',exact=True).set_input_files(str(ROOT/'attendance.jpg'))
            await expect(dlg.get_by_label('本页人数（不含表头）',exact=True)).to_have_value('3')
            await dlg.get_by_role('button',name='识别并裁切本页签名',exact=True).click()
            await expect(dlg.get_by_test_id('signature-row-1-1')).to_be_visible(timeout=150000)
            await dlg.get_by_label('第1页第1行评委账号',exact=True).select_option(id1)
            await dlg.get_by_label('确认第1页第1行签名匹配',exact=True).check()
            await dlg.get_by_role('button',name='确认绑定已核对的 1 位评委',exact=True).click()
            await expect(page.get_by_role('alertdialog').get_by_text('更换已绑定签名',exact=True)).to_be_visible()
            await page.get_by_role('alertdialog').get_by_role('button',name='确认更换',exact=True).click()
            await expect(dlg.get_by_test_id('signature-row-1-1')).to_have_count(0)
            await page.set_viewport_size({'width':820,'height':1180})
            await expect(dlg.get_by_role('heading',name='签到表签名核对',exact=True)).to_be_visible()
            await page.screenshot(path=str(ROOT/'ipad.png'))
            assert await page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
            report['checks'].append('签名预览、解除、JPG替换二次确认和iPad尺寸无水平溢出')
            assert not report['page_errors'], report['page_errors']
            report['passed']=True

        except Exception as e:
            report['failure']=type(e).__name__
            print('FAILED:',type(e).__name__)
            if admin_context:
                print(await page.locator('body').aria_snapshot())
                await page.screenshot(path=str(ROOT/'failure.png'))
            raise
        finally:
            report['phase']='cleanup'
            for jc,jp in judge_pages: await jc.close()
            if admin_context: await admin_context.close()
            await superpage.reload()
            await superpage.get_by_role('button',name=re.compile(r'^高校（')).click()
            await superpage.locator('select').first.select_option('100')
            schoolrow=superpage.locator('div.hairline-t').filter(has=superpage.get_by_text(NAME,exact=True))
            await expect(schoolrow).to_have_count(1)
            await schoolrow.get_by_role('button',name='删除',exact=True).click()
            await superpage.get_by_role('button',name='确认删除',exact=True).click()
            await superpage.wait_for_function("()=>document.body.innerText.includes('该校仍有评审数据') || document.body.innerText.includes('高校已删除')")
            if '高校已删除' not in await superpage.locator('body').inner_text():
                await superpage.get_by_role('button',name='一并永久删除',exact=True).click()
            await expect(superpage.get_by_text('高校已删除',exact=True)).to_be_visible(timeout=60000)
            await expect(superpage.get_by_text(NAME,exact=True)).to_have_count(0)
            report['cleanup_ui']=True
            (ROOT/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
            print(json.dumps(report,ensure_ascii=False,indent=2))
            await browser.close()

def prepare_fixture():
    from PIL import Image, ImageDraw, ImageFont
    font=ImageFont.truetype('/usr/share/fonts/opentype/noto-cjk/NotoSansCJK-VF.otf.ttc',44)
    pages=[]
    for number in (1,2):
        im=Image.new('RGB',(1400,1800),'white'); d=ImageDraw.Draw(im)
        for x in (100,300,620,950,1300): d.line((x,180,x,880),fill='black',width=3)
        for y in (180,280,480,680,880): d.line((100,y,1300,y),fill='black',width=3)
        for x,name in zip((120,360,690,1040),('序号','姓名','单位','签名')): d.text((x,200),name,font=font,fill='black')
        for i,name in enumerate(('张三','李四','王五')):
            y=330+200*i
            d.text((150,y),str(i+1),font=font,fill='black'); d.text((360,y),name,font=font,fill='black'); d.text((660,y),'测试学院',font=font,fill='black')
            if (number==1 and i<2) or (number==2 and i==2):
                d.line([(1010,y+30),(1080,y+60),(1040,y+10),(1120,y+35),(1070,y+90),(1190,y+30),(1250,y+40)],fill='black',width=5)
        im.save(ROOT/f'attendance{number}.png'); pages.append(im)
    pages[0].save(ROOT/'attendance.jpg',quality=95)
    pages[0].save(ROOT/'attendance.pdf',save_all=True,append_images=pages[1:],resolution=140)

ROOT.mkdir(parents=True,exist_ok=True)
prepare_fixture()
asyncio.run(main())
