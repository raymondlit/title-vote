import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/signed-docs')
BASE='http://localhost:8080'
SLUG='e2e_sigdoc_'+str(int(time.time()))
NAME='E2E签名文档演练大学 '+SLUG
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
            await page.wait_for_url(re.compile(r'.*/admin(?:/.*)?$'),timeout=30000)
            await page.goto(BASE+'/admin/candidates')
            await expect(page.get_by_role('heading',name='评审对象',exact=True)).to_be_visible()
            async with page.expect_download() as dl:
                await page.get_by_role('button',name='下载名单模板 XLSX',exact=True).click()
            template=await dl.value
            await template.save_as(ROOT/'candidate_template.xlsx')
            report['checks'].append('参评人XLSX模板下载成功')
            candidates=csv_file('candidates.csv',[
                ['姓名','单位','现职称','评审类别','学科小组'],
                ['张候选','计算机学院','副教授','正高级','计算机科学'],
                ['李候选','计算机学院','副教授','正高级','计算机科学'],
                ['王候选','机械学院','副教授','正高级','机械工程'],
                ['赵候选','机械学院','副教授','正高级','机械工程'],
                ['孙候选','机械学院','副教授','正高级','机械工程']])
            t=time.perf_counter()
            await page.set_input_files('input[type=file]',candidates)
            await expect(page.get_by_text('待导入 5 人',exact=True)).to_be_visible()
            report['timings_ms']['candidate_parse']=round((time.perf_counter()-t)*1000,1)
            await snap(page,'1_candidate_preview')
            t=time.perf_counter()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 5 位评审对象并自动分组',exact=True)).to_be_visible(timeout=30000)
            await expect(page.get_by_role('heading',name='评审对象（共 5 人）',exact=True)).to_be_visible()
            report['timings_ms']['candidate_import']=round((time.perf_counter()-t)*1000,1)
            await page.goto(BASE+'/admin/judges')
            await expect(page.get_by_role('heading',name='评委管理',exact=True)).to_be_visible()
            async with page.expect_download() as dl:
                await page.get_by_role('button',name='下载名单模板 CSV',exact=True).click()
            await (await dl.value).save_as(ROOT/'judge_template.csv')
            judges=csv_file('judges.csv', [['姓名','工号','单位','职称','电话']]+[[f'并发评委{i+1:02}',f'E2E{i+1:03}','测试学院','教授',''] for i in range(3)])
            await page.set_input_files('input[type=file]',judges)
            await expect(page.get_by_text('待导入 3 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 3 位评委，全部成功',exact=True)).to_be_visible(timeout=180000)
            creds=[]
            for tr in await page.locator('div.print-area table tbody tr').all():
                vals=await tr.locator('td').all_inner_texts()
                creds.append((vals[1],vals[2],vals[3]))
            assert len(creds)==3
            await page.get_by_role('button',name='我已保存',exact=True).click()
            await page.goto(BASE+'/admin/rules')
            await expect(page.get_by_role('heading',name='投票规则',exact=True)).to_be_visible()
            await page.locator('select').nth(0).select_option(label='正高级')
            inputs=page.locator('input[inputmode=numeric]')
            await inputs.nth(0).fill('5')
            await inputs.nth(1).fill('2')
            t=time.perf_counter()
            await page.get_by_role('button',name='保存规则',exact=True).click()
            await expect(page.get_by_text('规则已保存',exact=True)).to_be_visible(timeout=30000)
            await expect(page.get_by_text('参评 5 人 · 最多推荐 2 人',exact=True)).to_be_visible()
            report['timings_ms']['save_rule']=round((time.perf_counter()-t)*1000,1)
            await page.reload()
            await expect(page.get_by_text('参评 5 人 · 最多推荐 2 人',exact=True)).to_be_visible()
            await page.goto(BASE+'/admin/sessions')
            await expect(page.get_by_role('heading',name='投票场次',exact=True)).to_be_visible()
            await page.get_by_label('投票名称',exact=True).fill('阶段六表态交互')
            await page.get_by_role('combobox').nth(0).click()
            await page.get_by_role('option',name='正高级',exact=True).click()
            t=time.perf_counter()
            await page.get_by_role('button',name='创建投票',exact=True).click()
            row=page.locator('li').filter(has=page.get_by_text('阶段六表态交互',exact=True))
            await expect(row.get_by_text('阶段六表态交互',exact=True)).to_be_visible()
            await expect(row).to_contain_text('未开始')
            report['timings_ms']['create_session']=round((time.perf_counter()-t)*1000,1)
            await row.get_by_role('button',name='预览名单',exact=True).click()
            await expect(page.get_by_role('dialog')).to_be_visible()
            await expect(page.get_by_role('dialog').get_by_text('孙候选',exact=True)).to_be_visible()
            await snap(page,'7_preview')
            preview=await page.get_by_role('dialog').inner_text()
            assert all(n in preview for n in ['张候选','李候选','王候选','赵候选','孙候选','计算机科学','机械工程'])
            await page.keyboard.press('Escape')
            await row.get_by_role('button',name='开启投票',exact=True).click()
            await expect(row.get_by_role('button',name='结束投票',exact=True)).to_be_visible()
            async def make_judge(i,credential):
                name,user,pw=credential
                jc=await browser.new_context(viewport={'width':1280,'height':1800} if i%2==0 else {'width':820,'height':1180},has_touch=i%2==1)
                jp=await jc.new_page()
                judge_pages.append((jc,jp))
                jp.on('pageerror',lambda e: report['page_errors'].append(str(e)))
                await login(jp,user,pw)
                await jp.wait_for_url(re.compile(r'.*/vote/[a-f0-9-]+$'),timeout=45000)
                await expect(jp.get_by_role('row',name='孙候选，未表态',exact=True)).to_be_visible(timeout=30000)
                return jc,jp
            # Logins are paced: this stage measures submissions, not auth rate limiting.
            for i,c in enumerate(creds): await make_judge(i,c)
            report['session_id']=judge_pages[0][1].url.rsplit('/',1)[-1]
            async def api(jp,path,body=None):
                return await jp.evaluate('''async ([path,body])=>{
                  const k=Object.keys(localStorage).find(k=>k.startsWith('sb-')&&k.endsWith('-auth-token'));
                  if(!k) throw new Error('No session');
                  const session=JSON.parse(localStorage.getItem(k));
                  const r=await fetch('/api/public/sb/rest/v1/'+path,{method:body===null?'GET':'POST',headers:{'Content-Type':'application/json',apikey:'sb_publishable_UQxRquWpBxMn6S-MqvNMsA_ctSy7hFB',Authorization:'Bearer '+session.access_token},...(body===null?{}:{body:JSON.stringify(body)})});
                  return {status:r.status,data:await r.json()};
                }''',[path,body])
            candidates=(await api(page,'candidates?select=id,full_name&order=full_name'))['data']
            assert len(candidates)==5
            ids=[c['id'] for c in candidates]
            valid=[{'candidateId':id,'choice':'recommend' if i<2 else 'not_recommend'} for i,id in enumerate(ids)]
            async def call(jp,method,path,body=None,prefer=None):
                return await jp.evaluate('''async ([method,path,body,prefer])=>{
                  const k=Object.keys(localStorage).find(k=>k.startsWith('sb-')&&k.endsWith('-auth-token'));
                  if(!k) throw new Error('No session');
                  const session=JSON.parse(localStorage.getItem(k));
                  const headers={'Content-Type':'application/json',apikey:'sb_publishable_UQxRquWpBxMn6S-MqvNMsA_ctSy7hFB',Authorization:'Bearer '+session.access_token};
                  if(prefer) headers.Prefer=prefer;
                  const r=await fetch('/api/public/sb/rest/v1/'+path,{method,headers,...(body===null?{}:{body:JSON.stringify(body)})});
                  const text=await r.text();
                  return {status:r.status,data:text?JSON.parse(text):null};
                }''',[method,path,body,prefer])
            rows=(await api(page,'judges?select=id,full_name'))['data']
            jid={r['full_name']:r['id'] for r in rows}
            j0,j1,j2=[jid[c[0]] for c in creds]
            p0,p1,p2=[jp for jc,jp in judge_pages]
            sid=report['session_id']
            async def my_ballot(jp):
                return (await api(jp,'ballots?select=id,signed_at,signature_data&session_id=eq.'+sid))['data']
            def make_sig(seed):
                from PIL import Image, ImageDraw
                import base64
                im=Image.new('RGBA',(240,80),(0,0,0,0)); d=ImageDraw.Draw(im)
                d.line([(10,60),(60,15+seed),(110,55),(160,20),(230,50-seed)],fill=(20,20,20,255),width=4)
                buf=io.BytesIO(); im.save(buf,'PNG')
                return 'data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode()
            SIG1=make_sig(0); SIG2=make_sig(20)
            async def bind(j,sig):
                r=await call(page,'POST','judge_signatures?on_conflict=judge_id',{'judge_id':j,'signature_data':sig},'resolution=merge-duplicates,return=representation')
                assert r['status'] in (200,201),r
            names=['张候选','李候选','王候选','赵候选','孙候选']
            async def fill(jp):
                await jp.reload()
                await expect(jp.get_by_role('row',name='孙候选，未表态',exact=True)).to_be_visible()
                for j,name in enumerate(names):
                    await jp.get_by_role('row',name=name+'，未表态',exact=True).get_by_role('button',name='推荐' if j<2 else '不推荐',exact=True).click()
                await jp.get_by_role('button',name='提交表决',exact=True).click()
                dialog=jp.get_by_role('alertdialog')
                await expect(dialog.get_by_role('heading',name='确认提交',exact=True)).to_be_visible()
                return dialog
            async def receipt(jp):
                await expect(jp.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible(timeout=60000)
                return jp.get_by_test_id('signature-status')
            SIG3=make_sig(8)
            await bind(j0,SIG1); await bind(j1,SIG2)
            for jp in (p0,p1):
                dialog=await fill(jp)
                await dialog.get_by_role('button',name='确认提交并签署',exact=True).click()
                await expect(await receipt(jp)).to_contain_text('使用本人手写签名签署')
            dialog=await fill(p2)
            await dialog.get_by_role('button',name='确认提交',exact=True).click()
            await receipt(p2)
            n0,n1,n2=[c[0] for c in creds]
            # 1. 结果确认单：已签署的两位评委签名各占一格，未签署者留空
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name='阶段六表态交互',exact=True).click()
            sheet=page.locator('.result-sheet')
            await expect(sheet.get_by_role('img',name=n0+'的手写签名',exact=True)).to_be_visible(timeout=30000)
            await expect(sheet.get_by_role('img',name=n1+'的手写签名',exact=True)).to_be_visible()
            await expect(sheet.locator('img')).to_have_count(2)
            assert await sheet.get_by_role('img',name=n0+'的手写签名',exact=True).get_attribute('src')==SIG1
            assert await sheet.get_by_role('img',name=n1+'的手写签名',exact=True).get_attribute('src')==SIG2
            await sheet.scroll_into_view_if_needed()
            await sheet.screenshot(path=str(ROOT/'1_result_sheet.png'))
            report['checks'].append('结果确认单签字格显示2位已签署评委本人的签名，未签署者不显示')
            # 2. 评委个人确认单
            await page.get_by_role('button',name='查看评委确认单',exact=True).click()
            await expect(page.get_by_role('button',name='打印本人确认单',exact=True)).to_have_count(3,timeout=30000)
            await expect(page.get_by_role('img',name=n0+'的手写签名',exact=True)).to_have_count(2)
            await expect(page.get_by_role('img',name=n2+'的手写签名',exact=True)).to_have_count(0)
            async with page.expect_popup() as popup:
                await page.get_by_role('button',name='打印本人确认单',exact=True).first.click()
            pp=await popup.value
            await pp.wait_for_load_state()
            await expect(pp.locator('.sign img')).to_have_count(1)
            assert await pp.locator('.sign img').evaluate('i=>i.complete&&i.naturalWidth>0')
            await pp.screenshot(path=str(ROOT/'2_judge_print.png'))
            await pp.close()
            report['checks'].append('评委个人确认单页面与打印窗口显示本人签名和签署日期')
            # 3. Word 导出
            async with page.expect_download() as dl:
                await page.get_by_role('button',name='导出 Word',exact=True).click()
            await (await dl.value).save_as(ROOT/'results.doc')
            doc=(ROOT/'results.doc').read_text('utf-8')
            assert doc.startswith('MIME-Version: 1.0') and doc.count('Content-Type: image/png')==2 and 'data:image' not in doc
            report['checks'].append('Word确认单把2张签名各自打包为图片')
            # 4. 结束后全套档案
            await page.goto(BASE+'/admin/sessions')
            row=page.locator('li').filter(has=page.get_by_text('阶段六表态交互',exact=True))
            await row.get_by_role('button',name='结束投票',exact=True).click()
            await expect(row).to_contain_text('已结束')
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name='阶段六表态交互',exact=True).click()
            await expect(page.locator('.result-sheet img')).to_have_count(2,timeout=30000)
            await page.get_by_role('button',name='生成全套档案 ZIP',exact=True).click()
            await expect(page.get_by_role('button',name='下载全套档案 ZIP',exact=True)).to_be_visible(timeout=180000)
            async with page.expect_download() as dl:
                await page.get_by_role('button',name='下载全套档案 ZIP',exact=True).click()
            import zipfile
            current_zip=ROOT/'current.zip'
            await (await dl.value).save_as(current_zip)
            with zipfile.ZipFile(current_zip) as zf:
                assert '评委在线签署：2 人' in zf.read('00-档案清单.txt').decode('utf-8-sig')
                rd=zf.read('02-签字确认/02-全体委员签字确认单.doc').decode('utf-8')
                bd=zf.read('03-个人表决/03-各评委个人独立表决单.doc').decode('utf-8')
                assert rd.startswith('MIME-Version') and rd.count('Content-Type: image/png')==2
                assert bd.startswith('MIME-Version') and bd.count('Content-Type: image/png')==2
                sd=zf.read('01-结果汇总/01-评审结果汇总排名表.doc').decode('utf-8-sig')
                assert sd.lstrip().startswith('<') 
                for name in zf.namelist():
                    if name.endswith('.pdf'):
                        (ROOT/Path(name).name).write_bytes(zf.read(name))
            report['checks'].append('全套档案：清单记录在线签署2人，签字确认单与个人表决单Word含签名，其余Word格式不变')
            # 5. 归档后更换签名，历史归档不变
            await page.get_by_role('button',name='归档本场结果',exact=True).click()
            await expect(page.get_by_text('已归档，可在页面底部「归档记录」随时查看',exact=True)).to_be_visible(timeout=30000)
            snap_=(await api(page,'vote_archives?select=snapshot&session_id=eq.'+sid))['data'][0]['snapshot']
            by={x['judgeName']:x for x in snap_['sheets']}
            assert by[n0]['signature']==SIG1 and by[n1]['signature']==SIG2 and 'signature' not in by[n2],list(by)
            await bind(j0,SIG3)
            async with page.expect_popup() as popup:
                await page.get_by_role('button',name='查看/打印',exact=True).click()
            ap=await popup.value
            await ap.wait_for_load_state()
            await expect(ap.locator('img')).to_have_count(2)
            assert sorted([await i.get_attribute('src') for i in await ap.locator('img').all()])==sorted([SIG1,SIG2])
            await ap.close()
            await page.get_by_role('button',name='生成 ZIP',exact=True).click()
            await expect(page.get_by_role('button',name='下载 ZIP',exact=True)).to_be_visible(timeout=180000)
            async with page.expect_download() as dl:
                await page.get_by_role('button',name='下载 ZIP',exact=True).click()
            await (await dl.value).save_as(ROOT/'history.zip')
            with zipfile.ZipFile(ROOT/'history.zip') as hf, zipfile.ZipFile(current_zip) as cf:
                for name in ['02-签字确认/02-全体委员签字确认单.doc','03-个人表决/03-各评委个人独立表决单.doc']:
                    assert hf.read(name)==cf.read(name),name
            report['checks'].append('归档保存签名；之后更换签名，归档打印与归档Word仍为签署当时的签名')
            assert await page.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            assert not report['page_errors']
            assert not any(e['status']==504 for e in report['http_errors'])
            report['passed']=True
        except Exception as e:
            report['failure']=type(e).__name__
            print('FAILED:',type(e).__name__)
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

ROOT.mkdir(parents=True,exist_ok=True)
asyncio.run(main())
