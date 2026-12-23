import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/judge-signature')
BASE='http://localhost:8080'
SLUG='e2e_sign_'+str(int(time.time()))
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
            SIG1='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
            SIG2='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
            FORGED='data:image/png;base64,Rk9SR0VE'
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
            # 1. 评委不能自行绑定签名
            r=await call(p0,'POST','judge_signatures',{'judge_id':j0,'signature_data':SIG1})
            assert r['status']>=400 and r['data']['code']=='42501',r
            report['checks'].append('评委自行写入签名被拒绝')
            # 2. 管理员绑定：非 PNG 被拒，合格图片写入
            r=await call(page,'POST','judge_signatures',{'judge_id':j0,'signature_data':'data:image/jpeg;base64,AAAA'})
            assert r['status']>=400 and r['data']['code']=='23514',r
            r=await call(page,'POST','judge_signatures?on_conflict=judge_id',{'judge_id':j0,'signature_data':SIG1},'resolution=merge-duplicates,return=representation')
            assert r['status'] in (200,201) and r['data'][0]['signature_data']==SIG1,r
            report['checks'].append('管理员绑定签名成功，非PNG被拒绝')
            # 3. 评委只读到自己的签名
            mine=(await api(p0,'judge_signatures?select=judge_id,signature_data'))['data']
            assert mine==[{'judge_id':j0,'signature_data':SIG1}],mine
            assert (await api(p1,'judge_signatures?select=judge_id'))['data']==[]
            r=await call(p0,'PATCH','judge_signatures?judge_id=eq.'+j0,{'signature_data':FORGED},'return=representation')
            assert r['data']==[] or r['status']>=400,r
            assert (await api(p0,'judge_signatures?select=signature_data'))['data'][0]['signature_data']==SIG1
            report['checks'].append('评委仅能读取本人签名，无法读取他人或改写本人签名')
            # 4. 未绑定签名的评委选择签署：整票拒绝
            r=await api(p1,'rpc/submit_ballot',{'_session_id':sid,'_choices':valid,'_sign':True})
            assert r['status']>=400 and r['data']['code']=='P0001',r
            assert await my_ballot(p1)==[]
            report['checks'].append('未绑定签名时签署提交被整票拒绝，无残留')
            # 5. 已绑定签名的评委签署提交：快照固化
            r=await api(p0,'rpc/submit_ballot',{'_session_id':sid,'_choices':valid,'_sign':True})
            assert r['status']==200 and r['data']['signedAt'],r
            b=await my_ballot(p0)
            assert len(b)==1 and b[0]['signature_data']==SIG1 and b[0]['signed_at'],b
            # 6. 更换、删除签名不影响已提交选票；评委不能改快照
            r=await call(page,'POST','judge_signatures?on_conflict=judge_id',{'judge_id':j0,'signature_data':SIG2},'resolution=merge-duplicates,return=representation')
            assert r['data'][0]['signature_data']==SIG2,r
            r=await call(p0,'PATCH','ballots?id=eq.'+b[0]['id'],{'signature_data':FORGED},'return=representation')
            assert r['data']==[] or r['status']>=400,r
            r=await call(page,'DELETE','judge_signatures?judge_id=eq.'+j0)
            assert r['status']==204,r
            assert (await api(page,'judge_signatures?select=judge_id&judge_id=eq.'+j0))['data']==[]
            after=await my_ballot(p0)
            assert after==b,after
            report['checks'].append('签署提交固化签名快照；更换或删除签名、评委改写均不影响已提交选票')
            # 7. 旧调用方式（不带签署参数）照常提交且不带签名
            r=await api(p1,'rpc/submit_ballot',{'_session_id':sid,'_choices':valid})
            assert r['status']==200 and r['data']['signedAt'] is None,r
            b1=await my_ballot(p1)
            assert len(b1)==1 and b1[0]['signature_data'] is None and b1[0]['signed_at'] is None,b1
            report['checks'].append('不签署的原有提交方式不变')
            # 8. 直接写选票时伪造的签名图片与时间不被采信
            r=await call(page,'POST','judge_signatures?on_conflict=judge_id',{'judge_id':j2,'signature_data':SIG2},'resolution=merge-duplicates,return=representation')
            assert r['status'] in (200,201),r
            r=await call(p2,'POST','ballots',{'session_id':sid,'judge_id':j2,'signed_at':'2000-01-01T00:00:00Z','signature_data':FORGED},'return=representation')
            if r['status']<400:
                assert r['data'][0]['signature_data']==SIG2 and not r['data'][0]['signed_at'].startswith('2000'),r
            b2=await my_ballot(p2)
            assert all(x['signature_data'] in (None,SIG2) for x in b2),b2
            report['checks'].append('伪造的签名图片与签署时间不被采信')
            # 管理员可在选票上读到快照
            ballots=(await api(page,'ballots?select=judge_id,signature_data&session_id=eq.'+sid))['data']
            assert {x['judge_id']:x['signature_data'] for x in ballots}[j0]==SIG1
            report['checks'].append('管理员可读取选票签名快照')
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
