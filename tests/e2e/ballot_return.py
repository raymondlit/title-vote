import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/ballot-return')
BASE='http://localhost:8080'
SLUG='e2e_return_'+str(int(time.time()))
NAME='E2E选票退回演练大学 '+SLUG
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
                async def judge_error(r):
                    if r.status >= 400 and '/rest/v1/' in r.url:
                        report.setdefault('judge_request_errors',[]).append({'path':r.url.split('/rest/v1/')[-1].split('?')[0], 'status':r.status, 'error':await r.json()})
                jp.on('response',judge_error)
                await login(jp,user,pw)
                await expect(jp.get_by_role('heading',name='阶段六表态交互',exact=True)).to_be_visible(timeout=30000)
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
            for j in [j0,j1,j2]: await bind(j,SIG1)
            for jp in [p0,p1,p2]:
                r=await api(jp,'rpc/submit_ballot',{'_session_id':sid,'_choices':valid,'_sign':True,'_revision':0})
                assert r['status']==200,r
            before=(await api(page,'ballots?select=id,judge_id,signed_at,signature_data&session_id=eq.'+sid))['data']
            assert len(before)==3 and all(b['signed_at'] for b in before)
            await p0.reload()
            await expect(p0.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible()
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name='阶段六表态交互',exact=True).click()
            await expect(page.locator('.result-sheet')).to_contain_text('实际提交 3 人')
            async def retreat(target,reason,pw):
                await target.click()
                dialog=page.get_by_role('dialog')
                await expect(dialog.get_by_role('heading',name=re.compile('退回 .* 位评委选票'))).to_be_visible()
                await dialog.get_by_role('textbox',name='退回原因',exact=True).fill(reason)
                await dialog.get_by_label('请输入您的管理员登录密码以确认退回',exact=True).fill(pw)
                await dialog.get_by_role('button',name='核验密码并退回',exact=True).click()
                return dialog
            single=page.locator('li').filter(has=page.get_by_role('checkbox',name='选择退回 '+creds[0][0],exact=True))
            d=await retreat(single.get_by_role('button',name='退回重投',exact=True),'修正第一位对象','incorrect-password')
            await expect(d.get_by_role('alert')).to_contain_text('密码不正确')
            assert len((await api(page,'ballots?select=id&session_id=eq.'+sid))['data'])==3
            await d.get_by_role('button',name='取消',exact=True).click()
            d=await retreat(single.get_by_role('button',name='退回重投',exact=True),'修正第一位对象',password)
            await expect(d).to_have_count(0)
            await expect(page.locator('.result-sheet')).to_contain_text('实际提交 2 人')
            await expect(p0.get_by_text(re.compile('本场选票已被退回：修正第一位对象'))).to_be_visible()
            for c in candidates:
                choice=next(v['choice'] for v in valid if v['candidateId']==c['id'])
                await expect(p0.get_by_role('row',name=c['full_name']+'，'+('推荐' if choice=='recommend' else '不推荐'),exact=True)).to_be_visible()
            after=(await api(page,'ballots?select=id,judge_id,signed_at,signature_data&session_id=eq.'+sid))['data']
            assert sorted(after,key=lambda b:b['id'])==sorted([b for b in before if b['judge_id']!=j0],key=lambda b:b['id'])
            old=await api(p0,'rpc/submit_ballot',{'_session_id':sid,'_choices':valid,'_sign':True,'_revision':0})
            assert old['status']>=400 and '已退回' in old['data']['message'],old
            audit=(await api(p0,'ballot_returns?select=revision,choices,original_ballot&session_id=eq.'+sid))['data']
            assert len(audit)==1 and audit[0]['revision']==1 and audit[0]['original_ballot']['signature_data']==SIG1
            assert sorted(audit[0]['choices'],key=lambda x:x['candidateId'])==sorted(valid,key=lambda x:x['candidateId'])
            others=(await api(p1,'ballot_returns?select=id&session_id=eq.'+sid))['data']; assert not others
            report['checks'].append('密码错误不退回；单人退回扣减计票，保留原选择并自动打开重投；他人选票不变，旧版本拒收，原签名留痕且仅本人读回')
            rec=next(c for c in candidates if next(v for v in valid if v['candidateId']==c['id'])['choice']=='recommend')
            no=next(c for c in candidates if next(v for v in valid if v['candidateId']==c['id'])['choice']=='not_recommend')
            await p0.get_by_role('row',name=rec['full_name']+'，推荐',exact=True).get_by_role('button',name='不推荐',exact=True).click()
            await p0.get_by_role('row',name=no['full_name']+'，不推荐',exact=True).get_by_role('button',name='推荐',exact=True).click()
            await p0.get_by_role('button',name='提交表决',exact=True).click()
            cd=p0.get_by_role('alertdialog')
            await expect(cd.get_by_role('checkbox',name='授权使用本人手写签名签署本表决单',exact=True)).to_be_checked()
            await cd.get_by_role('button',name='确认提交并签署',exact=True).click()
            await expect(p0.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible()
            await expect(p0.get_by_test_id('signature-status')).to_contain_text('使用本人手写签名签署')
            new=(await my_ballot(p0))[0]; assert new['id']!=next(b['id'] for b in before if b['judge_id']==j0) and new['signed_at']
            await expect(page.locator('.result-sheet')).to_contain_text('实际提交 3 人')
            report['checks'].append('仅修改两人的表态后重新提交并重新授权签名，新选票与结果恢复')
            for i in [1,2]: await page.get_by_role('checkbox',name='选择退回 '+creds[i][0],exact=True).check()
            d=await retreat(page.get_by_role('button',name='批量退回选票',exact=True),'批量复核',password)
            await expect(d).to_have_count(0)
            await expect(page.locator('.result-sheet')).to_contain_text('实际提交 1 人')
            for jp in [p1,p2]:
                await jp.reload()
                await expect(jp.get_by_text(re.compile('本场选票已被退回：批量复核'))).to_be_visible()
                for c in candidates:
                    choice=next(v['choice'] for v in valid if v['candidateId']==c['id'])
                    await expect(jp.get_by_role('row',name=c['full_name']+'，'+('推荐' if choice=='recommend' else '不推荐'),exact=True)).to_be_visible()
            await page.screenshot(path=str(ROOT/'returned.png'))
            await p1.screenshot(path=str(ROOT/'restored.png'))
            r=await api(p1,'rpc/return_ballots',{'_school_id':before[0].get('school_id',sid),'_session_id':sid,'_ballot_ids':[new['id']],'_actor':j1,'_reason':'forged'})
            assert r['status']>=400,r
            report['checks'].append('批量两位退回后计票剩1人，各自恢复原选择，评委不能直接调用退回操作')
            await page.goto(BASE+'/admin/sessions')
            row=page.locator('li').filter(has=page.get_by_text('阶段六表态交互',exact=True))
            await row.get_by_role('button',name='结束投票',exact=True).click()
            await expect(row).to_contain_text('已结束')
            await page.goto(BASE+'/admin/results')
            await page.get_by_role('combobox').first.click()
            await page.get_by_role('option',name='阶段六表态交互',exact=True).click()
            await expect(page.get_by_role('button',name='退回重投',exact=True)).to_be_disabled()
            report['checks'].append('已结束场次禁用退回，需先重新开放')
            assert not report['page_errors'],report['page_errors']
            report['passed']=True
        except Exception as e:
            report['failure']=type(e).__name__
            print('FAILED:',str(e).split('Aria snapshot:')[0])
            for _,jp in judge_pages:
                await jp.locator('input[type=password]').evaluate_all("els=>els.forEach(el=>el.value='')")
                print(await jp.locator('body').aria_snapshot())
            print(await page.locator('body').aria_snapshot())
            raise RuntimeError(str(e).split('Aria snapshot:')[0]) from None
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
