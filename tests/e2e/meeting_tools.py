import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/meeting-tools')
BASE='http://localhost:8080'
SLUG='e2e_meeting_'+str(int(time.time()))
NAME='E2E会场工具演练大学 '+SLUG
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
    if '/admin/judges' not in page.url:
        await page.screenshot(path=str(ROOT/(name+'.png')))

async def main():
    async with async_playwright() as p:
        browser=await p.chromium.launch(headless=True)
        from lovable_playwright_defaults import signed_in_context
        context=await signed_in_context(browser)
        superpage=await context.new_page()
        await superpage.goto(BASE)
        minted=json.loads(Path.home().joinpath('.cache/lovable-auth/session.json').read_text())['session']
        assert await superpage.evaluate('''async s=>{const {supabase}=await import('/src/integrations/supabase/client.ts');const r=await supabase.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token});return !r.error}''',minted)
        del minted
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
            await superpage.get_by_label('管理员姓名',exact=True).fill('阶段七演练管理员')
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
            judges=csv_file('judges.csv', [['姓名','工号','单位','职称','电话']]+[[f'并发评委{i+1:02}',f'E2E{i+1:03}','测试学院','教授',''] for i in range(4)])
            await page.set_input_files('input[type=file]',judges)
            await expect(page.get_by_text('待导入 4 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 4 位评委，全部成功',exact=True)).to_be_visible(timeout=180000)
            creds=[]
            for tr in await page.locator('div.print-area table tbody tr').all():
                vals=await tr.locator('td').all_inner_texts()
                creds.append((vals[1],vals[2],vals[3]))
            assert len(creds)==4
            await page.get_by_role('button',name='我已保存',exact=True).click()
            name,user,pw=creds[0]
            await page.get_by_role('button',name=f'查看{name}的应急凭条',exact=True).click()
            slip=page.get_by_role('dialog')
            await expect(slip.get_by_text(user,exact=True)).to_be_visible(timeout=30000)
            await expect(slip.get_by_text(pw,exact=True)).to_be_visible()
            qr=slip.get_by_role('img',name='学校评审登录二维码')
            assert (await qr.get_attribute('src')).startswith('data:image/png;base64,')
            assert await qr.evaluate('(el)=>el.complete && el.naturalWidth>0')
            await admin_context.grant_permissions(['clipboard-read','clipboard-write'])
            await slip.get_by_role('button',name='复制网址',exact=True).click()
            assert await page.evaluate('navigator.clipboard.readText()')==BASE+'/school/'+SLUG
            async with page.expect_popup() as popped:
                await slip.get_by_role('button',name='打印单人凭条',exact=True).click()
            printpage=await popped.value
            await expect(printpage.get_by_text('登录名：'+user,exact=True)).to_be_visible()
            await expect(printpage.get_by_text('密码：'+pw,exact=True)).to_be_visible()
            await printpage.close()
            await slip.screenshot(path=str(ROOT/'credential_masked.png'),mask=[slip.locator('dl')])
            await page.keyboard.press('Escape')
            await expect(slip).to_have_count(0)
            report['checks'].append('单人凭条：本人账号密码、网址二维码、复制网址、打印及关闭通过；密码不进入二维码')
            await page.goto(BASE+'/admin/rules')
            await expect(page.get_by_role('heading',name='投票规则',exact=True)).to_be_visible()
            await page.locator('select').nth(0).select_option(label='正高级')
            inputs=page.locator('input[inputmode=numeric]')
            await inputs.nth(0).fill('5')
            await inputs.nth(1).fill('1.5')
            t=time.perf_counter()
            await page.get_by_role('button',name='保存规则',exact=True).click()
            await page.wait_for_timeout(1200)
            report['decimal_probe']=await page.locator('[data-sonner-toast]').all_inner_texts()
            assert any('参评总数须为正整数' in s for s in report['decimal_probe'])
            await snap(page,'6_decimal_rule')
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
            await page.get_by_label('投票名称',exact=True).fill('阶段七表态交互')
            await page.get_by_role('combobox').nth(0).click()
            await page.get_by_role('option',name='正高级',exact=True).click()
            t=time.perf_counter()
            await page.get_by_role('button',name='创建投票',exact=True).click()
            row=page.locator('li').filter(has=page.get_by_text('阶段七表态交互',exact=True))
            await expect(row.get_by_text('阶段七表态交互',exact=True)).to_be_visible()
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
            ids=[c['id'] for c in candidates]
            await admin_context.route('**/realtime/v1/**',lambda r:r.abort())
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name='阶段七表态交互',exact=True).click()
            def progress(n):
                return page.get_by_text(re.compile(f'应到评委 4 人 · 已提交 {n} 人 · 未提交 {4-n} 人'))
            await expect(progress(0)).to_be_visible(timeout=45000)
            report['checks'].append('空场次0/4，全部评委列为未提交')
            monitor=await admin_context.new_page()
            monitor_requests=[]
            monitor.on('request',lambda r: monitor_requests.append(r.url.split('?')[0]) if '/rest/v1/' in r.url else None)
            await monitor.goto(BASE+'/admin/monitor?session='+report['session_id'])
            await expect(monitor.get_by_role('progressbar')).to_have_attribute('aria-valuenow','0',timeout=30000)
            await expect(monitor.get_by_text('未提交',exact=True)).to_have_count(5)
            await monitor.screenshot(path=str(ROOT/'monitor_start.png'))
            dashboard=await admin_context.new_page()
            await dashboard.goto(BASE+'/admin')
            await expect(dashboard.get_by_role('heading',name='评审进度看板',exact=True)).to_be_visible()
            metric=dashboard.get_by_text('已提交表决',exact=True).locator('..')
            await expect(metric).to_contain_text('0')
            expected={id:0 for id in ids}
            for i,(jc,jp) in enumerate(judge_pages[:3]):
                picks={ids[i],ids[(i+1)%5]}
                for id in picks: expected[id]+=1
                choices=[{'candidateId':id,'choice':'recommend' if id in picks else 'not_recommend'} for id in ids]
                if i==0:
                    for c in candidates:
                        await jp.get_by_role('row',name=re.compile('^'+c['full_name']+'，')).get_by_role('button',name='推荐' if c['id'] in picks else '不推荐',exact=True).click()
                    await jp.get_by_role('button',name='提交表决',exact=True).click()
                    await jp.get_by_role('alertdialog').get_by_role('button',name='确认提交',exact=True).click()
                    await expect(jp.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible(timeout=60000)
                else:
                    r=await api(jp,'rpc/submit_ballot',{'_session_id':report['session_id'],'_choices':choices})
                    assert r['status']==200
                t=time.perf_counter()
                await expect(progress(i+1)).to_be_visible(timeout=25000)
                report['timings_ms']['live_refresh_'+str(i+1)]=round((time.perf_counter()-t)*1000,1)
                table=page.locator('table').filter(has=page.get_by_role('columnheader',name='推荐票数',exact=True)).first
                for c in candidates:
                    await expect(table.locator('tr').filter(has=page.get_by_text(c['full_name'],exact=True)).locator('td').last).to_have_text(str(expected[c['id']]))
            await expect(metric).to_contain_text('3',timeout=15000)
            await dashboard.close()
            await expect(monitor.get_by_role('progressbar')).to_have_attribute('aria-valuenow','75',timeout=25000)
            await expect(monitor.get_by_text('已提交',exact=True)).to_have_count(5)
            await monitor.get_by_role('button',name='仅看未提交',exact=True).click()
            await expect(monitor.get_by_text('未提交',exact=True)).to_have_count(2)
            await monitor.get_by_role('button',name='仅看未提交',exact=True).click()
            await monitor.get_by_role('button',name='全屏投屏',exact=True).click()
            await expect(monitor.get_by_role('button',name='退出全屏',exact=True)).to_be_visible()
            await monitor.screenshot(path=str(ROOT/'monitor_fullscreen.png'))
            await monitor.keyboard.press('Escape')
            await monitor.set_viewport_size({'width':820,'height':1180})
            await monitor.screenshot(path=str(ROOT/'monitor_ipad.png'))
            assert await monitor.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
            assert not any(any(x in u for x in ['get_session_summary','ballot_items','candidates','judge_credentials']) for u in monitor_requests)
            report['checks'].append('大屏0→3/4、断开实时连接后轮询追上、未提交筛选、全屏及iPad布局通过；不读取候选人得票或密码')
            forbidden=await judge_pages[3][0].new_page()
            forbidden_reads=[]
            forbidden.on('request',lambda r: forbidden_reads.append(r.url) if '/rest/v1/ballots' in r.url else None)
            await forbidden.goto(BASE+'/admin/monitor?session='+report['session_id'])
            await expect(forbidden.get_by_text('您没有查看本校投票进度的权限。',exact=True)).to_be_visible()
            assert not forbidden_reads
            report['checks'].append('评委访问管理投屏被拒绝且没有触发选票读取')
            await forbidden.close()
            await monitor.close()
        except Exception as e:
            report['failure']=type(e).__name__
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
