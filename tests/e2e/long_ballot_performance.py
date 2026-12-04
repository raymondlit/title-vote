import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/long-ballot')
BASE='http://localhost:8080'
SLUG='e2e_long_'+str(int(time.time()))
NAME='E2E表态演练大学 '+SLUG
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
    await page.wait_for_timeout(300)
    await page.screenshot(path=str(ROOT/(name+'.png')))

async def main():
    from lovable_playwright_defaults import signed_in_context
    async with async_playwright() as p:
        browser=await p.chromium.launch(headless=True)
        context=await signed_in_context(browser, viewport={'width':1280,'height':1800})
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
            await superpage.locator('select').first.select_option(label=NAME)
            await superpage.get_by_label('管理员姓名',exact=True).fill('阶段五演练管理员')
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
            await page.wait_for_url(re.compile(r'.*/admin(?:/.*)?$'),timeout=30000)
            await page.goto(BASE+'/admin/candidates')
            await expect(page.get_by_role('heading',name='评审对象',exact=True)).to_be_visible()
            candidates=csv_file('candidates.csv',[['姓名','单位','现职称','评审类别','学科小组']]+[[f'候选{i:02d}','演练学院','讲师','副高级','演练学科'] for i in range(1,85)])
            await page.set_input_files('input[type=file]',candidates)
            await expect(page.get_by_text('待导入 84 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 84 位评审对象并自动分组',exact=True)).to_be_visible(timeout=30000)
            await page.goto(BASE+'/admin/judges')
            judges=csv_file('judges.csv',[['姓名','工号','单位','职称','电话'],['演练评委A','E2E001','演练学院','教授',''],['演练评委B','E2E002','演练学院','教授','']])
            await page.set_input_files('input[type=file]',judges)
            await expect(page.get_by_text('待导入 2 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 2 位评委，全部成功',exact=True)).to_be_visible(timeout=60000)
            creds=[]
            for tr in await page.locator('div.print-area table tbody tr').all():
                vals=await tr.locator('td').all_inner_texts()
                creds.append((vals[2],vals[3]))
            assert len(creds)==2
            await page.get_by_role('button',name='我已保存',exact=True).click()
            await page.goto(BASE+'/admin/rules')
            await page.locator('select').nth(0).select_option(label='副高级')
            await page.locator('input[inputmode=numeric]').nth(0).fill('84')
            await page.locator('input[inputmode=numeric]').nth(1).fill('57')
            await page.get_by_role('button',name='保存规则',exact=True).click()
            await expect(page.get_by_text('规则已保存',exact=True)).to_be_visible()
            await page.goto(BASE+'/admin/sessions')
            await page.get_by_label('投票名称',exact=True).fill('长名单性能演练')
            await page.get_by_role('combobox').nth(0).click()
            await page.get_by_role('option',name='副高级',exact=True).click()
            await page.get_by_role('button',name='创建投票',exact=True).click()
            sr=page.locator('li').filter(has=page.get_by_text('长名单性能演练',exact=True))
            await sr.get_by_role('button',name='开启投票',exact=True).click()
            await expect(sr.get_by_role('button',name='结束投票',exact=True)).to_be_visible()
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name=re.compile('长名单性能演练')).click()
            await expect(page.get_by_text(re.compile('应到评委 2 人 · 已提交 0 人'))).to_be_visible()
            for i,(user,pw) in enumerate(creds):
                jc=await browser.new_context(viewport={'width':1280,'height':1800} if i==0 else {'width':820,'height':1180},has_touch=i==1)
                await jc.add_init_script("""(()=>{window.__scrollCalls=[];window.__draftWrites=0;const scroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(o){window.__scrollCalls.push(o?.behavior);return scroll.call(this,o)};const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('vote-draft:'))window.__draftWrites++;return set.call(this,k,v)}})()""")
                jp=await jc.new_page()
                judge_pages.append((jc,jp))
                jp.on('pageerror',lambda e: report['page_errors'].append(str(e)))
                await login(jp,user,pw)
                await jp.wait_for_url(re.compile(r'.*/vote/[a-f0-9-]+$'),timeout=30000)
                await expect(jp.locator('tr.vote-candidate-row')).to_have_count(84)
                await expect(jp.get_by_role('button',name=re.compile('剩余.*全部设为'))).to_have_count(0)
                await jp.get_by_role('button',name='提交表决',exact=True).click()
                await expect(jp.get_by_role('alertdialog')).to_contain_text('84 人未表态')
                await jp.get_by_role('button',name='定位未表态人员',exact=True).click()
                await expect(jp.locator('tr.vote-candidate-row[data-active=true]')).to_have_attribute('aria-label','候选01，未表态')
                report['checks'].append(('电脑' if i==0 else 'iPad')+'漏选提交后定位第一位未表态')
                # First decision by real click/touch; remaining rapid choices through keyboard.
                button=jp.get_by_role('row',name='候选01，未表态',exact=True).get_by_role('button',name='推荐',exact=True)
                await (button.tap() if i==1 else button.click())
                await expect(jp.get_by_role('row',name='候选02，未表态',exact=True)).to_have_attribute('data-active','true')
                before=await jp.evaluate('window.__draftWrites')
                for n in range(2,58):
                    await jp.keyboard.press('1')
                    await expect(jp.get_by_role('row',name=f'候选{n:02d}，推荐',exact=True)).to_have_count(1)
                    await expect(jp.get_by_role('row',name=f'候选{n+1:02d}，未表态',exact=True)).to_have_attribute('data-active','true')
                await expect(jp.get_by_text('表态完成 57/84',exact=True)).to_be_visible()
                await jp.wait_for_timeout(400)
                writes=await jp.evaluate('window.__draftWrites')-before
                assert writes<56, writes
                assert 'smooth' not in await jp.evaluate('window.__scrollCalls')
                report.setdefault('draft_write_counts',[]).append(writes)
                await jp.get_by_role('button',name=re.compile('剩余 27 人全部设为')).click()
                await expect(jp.get_by_role('alertdialog')).to_contain_text('不会提交选票')
                await jp.get_by_role('button',name='取消',exact=True).click()
                await expect(jp.get_by_text('表态完成 57/84',exact=True)).to_be_visible()
                await jp.get_by_role('button',name=re.compile('剩余 27 人全部设为')).click()
                await jp.get_by_role('button',name='确认补齐表态',exact=True).click()
                await expect(jp.get_by_text('表态完成 84/84',exact=True)).to_be_visible()
                await expect(jp.get_by_role('row',name=re.compile('，不推荐$'))).to_have_count(27)
                await jp.wait_for_timeout(400)
                await jp.reload()
                await expect(jp.get_by_text('表态完成 84/84',exact=True)).to_be_visible(timeout=30000)
                await expect(jp.get_by_role('row',name=re.compile('，推荐$'))).to_have_count(57)
                assert not await jp.evaluate('document.documentElement.scrollWidth>innerWidth')
                await snap(jp,f'{i+1}_filled')
                # Verify edit remains possible, and pagehide flushes without waiting 300ms.
                reject=jp.get_by_role('row',name='候选84，不推荐',exact=True).get_by_role('button',name='不推荐',exact=True)
                await reject.click()
                await jp.evaluate("window.dispatchEvent(new Event('pagehide'))")
                await jp.reload()
                await expect(jp.get_by_text('表态完成 83/84',exact=True)).to_be_visible()
                await jp.get_by_role('button',name=re.compile('剩余 1 人全部设为')).click()
                await jp.get_by_role('button',name='确认补齐表态',exact=True).click()
                report['checks'].append(('电脑' if i==0 else 'iPad')+'84人/57名额：批量补齐可取消、可改选，刷新及离页恢复，长名单无平滑滚动')
                await jp.get_by_role('button',name='提交表决',exact=True).click()
                await jp.get_by_role('button',name='确认提交',exact=True).click()
                await expect(jp.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible(timeout=60000)
                await snap(jp,f'{i+1}_submitted')
            await expect(page.get_by_text(re.compile('应到评委 2 人 · 已提交 2 人'))).to_be_visible(timeout=30000)
            await snap(page,'3_results')
            report['checks'].append('两位评委原子提交后管理端计票自动显示2/2，无需手动刷新')
            assert not report['page_errors']
            report['passed']=True

        except Exception as e:
            report['failure']=type(e).__name__
            if 'jp' in locals() and '/vote/' in jp.url:
                print('ACTIVE:',await jp.locator('tr.vote-candidate-row[data-active=true]').get_attribute('aria-label') if await jp.locator('tr.vote-candidate-row[data-active=true]').count()==1 else 'multiple')
                await snap(jp,'judge_failure')
            if 'page' in locals():
                print('CURRENT PAGE:',page.url)
                print('HEADINGS:',await page.get_by_role('heading').all_inner_texts())
                print('NOTICES:',await page.locator('[data-sonner-toast]').all_inner_texts())
                if '/admin/judges' not in page.url:
                    await snap(page,'failure')
            print('FAILED STEP:',type(e).__name__)
            raise
        finally:
            report['phase']='cleanup'
            for jc,jp in judge_pages: await jc.close()
            if admin_context: await admin_context.close()
            # Destructive cleanup is scoped only to the unique school created above.
            await superpage.reload()
            await superpage.get_by_role('button',name=re.compile(r'^高校（')).click()
            await superpage.locator('select').first.select_option('100')
            schoolrow=superpage.locator('div.hairline-t').filter(has=superpage.get_by_text(NAME,exact=True))
            await expect(schoolrow).to_have_count(1)
            await schoolrow.get_by_role('button',name='删除',exact=True).click()
            await superpage.get_by_role('button',name='确认删除',exact=True).click()
            await superpage.wait_for_function("()=>document.body.innerText.includes('该校仍有评审数据') || document.body.innerText.includes('高校已删除')")
            if '高校已删除' not in await superpage.locator('body').inner_text():
                await expect(superpage.get_by_role('button',name='一并永久删除',exact=True)).to_be_visible(timeout=30000)
                await superpage.get_by_role('button',name='一并永久删除',exact=True).click()
            await expect(superpage.get_by_text('高校已删除',exact=True)).to_be_visible(timeout=60000)
            await expect(superpage.get_by_text(NAME,exact=True)).to_have_count(0)
            report['cleanup_ui']=True
            (ROOT/'report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
            print(json.dumps(report,ensure_ascii=False,indent=2))
            await browser.close()

ROOT.mkdir(parents=True,exist_ok=True)
asyncio.run(main())
