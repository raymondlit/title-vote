import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
ROOT=Path('/tmp/browser/judge-sign-ui')
BASE='http://localhost:8080'
SLUG='e2e_signui_'+str(int(time.time()))
NAME='E2E一键签署演练大学 '+SLUG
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
            await bind(j0,SIG1); await bind(j1,SIG1)
            # 1. 已绑定签名：确认提交时默认授权，一次点击完成提交与签署
            dialog=await fill(p0)
            box=dialog.get_by_role('checkbox',name='授权使用本人手写签名签署本表决单',exact=True)
            await expect(box).to_be_checked()
            await expect(dialog.get_by_role('img',name='本人手写签名',exact=True)).to_be_visible()
            await snap(p0,'1_confirm_sign')
            await dialog.get_by_role('button',name='确认提交并签署',exact=True).click()
            status=await receipt(p0)
            await expect(status).to_contain_text('使用本人手写签名签署')
            await expect(p0.get_by_role('button',name='一键签署确认',exact=True)).to_have_count(0)
            await expect(p0.locator('.print-area').get_by_role('img',name=creds[0][0]+'的手写签名',exact=True)).to_be_visible()
            b=await my_ballot(p0)
            assert len(b)==1 and b[0]['signed_at'] and b[0]['signature_data']==SIG1,b
            await snap(p0,'2_signed_receipt')
            await p0.reload()
            await expect(await receipt(p0)).to_contain_text('使用本人手写签名签署')
            await expect(p0.locator('.print-area').get_by_role('img',name=creds[0][0]+'的手写签名',exact=True)).to_be_visible()
            report['checks'].append('已绑定签名的评委一次点击完成提交并签署，确认单显示签名，刷新后保持')
            # 2. 取消授权：只提交不签署；之后在确认单上一键签署
            dialog=await fill(p1)
            await dialog.get_by_role('checkbox',name='授权使用本人手写签名签署本表决单',exact=True).click()
            await dialog.get_by_role('button',name='确认提交',exact=True).click()
            status=await receipt(p1)
            await expect(status).to_contain_text('尚未签署')
            b1=await my_ballot(p1)
            assert len(b1)==1 and b1[0]['signed_at'] is None and b1[0]['signature_data'] is None,b1
            await expect(p1.locator('.print-area img')).to_have_count(0)
            # 他人与管理员都不能代签
            r=await call(p0,'PATCH','ballots?id=eq.'+b1[0]['id'],{'signed_at':'2026-01-01T00:00:00Z'},'return=representation')
            assert r['data']==[] or r['status']>=400,r
            r=await call(page,'PATCH','ballots?id=eq.'+b1[0]['id'],{'signed_at':'2026-01-01T00:00:00Z'},'return=representation')
            assert r['data']==[] or r['status']>=400,r
            assert (await my_ballot(p1))==b1
            await status.get_by_role('button',name='一键签署确认',exact=True).click()
            sign=p1.get_by_role('alertdialog')
            await expect(sign.get_by_role('img',name=creds[1][0]+'的手写签名',exact=True)).to_be_visible()
            await snap(p1,'3_post_sign_dialog')
            await sign.get_by_role('button',name='确认签署',exact=True).click()
            await expect(status).to_contain_text('使用本人手写签名签署')
            await expect(p1.locator('.print-area').get_by_role('img',name=creds[1][0]+'的手写签名',exact=True)).to_be_visible()
            b1=await my_ballot(p1)
            assert b1[0]['signed_at'] and not b1[0]['signed_at'].startswith('2026-01-01') and b1[0]['signature_data']==SIG1,b1
            # 签署后不可撤销、不可改时间或图片
            for body in [{'signed_at':None},{'signed_at':'2000-01-01T00:00:00Z'},{'signature_data':SIG2},{'submitted_at':'2000-01-01T00:00:00Z'}]:
                r=await call(p1,'PATCH','ballots?id=eq.'+b1[0]['id'],body,'return=representation')
                assert r['data']==[] or r['status']>=400,(body,r)
            assert (await my_ballot(p1))==b1
            report['checks'].append('不授权时仅提交；本人可事后一键签署；他人和管理员不能代签；签署后不可撤销或改动')
            # 3. 未绑定签名：没有授权选项，照常提交；绑定后可补签
            dialog=await fill(p2)
            await expect(dialog.get_by_role('checkbox')).to_have_count(0)
            await dialog.get_by_role('button',name='确认提交',exact=True).click()
            status=await receipt(p2)
            await expect(status).to_contain_text('尚未为您绑定手写签名')
            b2=await my_ballot(p2)
            r=await call(p2,'PATCH','ballots?id=eq.'+b2[0]['id'],{'signed_at':'2026-01-01T00:00:00Z'},'return=representation')
            assert r['status']>=400 and r['data']['code']=='P0001',r
            assert (await my_ballot(p2))==b2 and b2[0]['signed_at'] is None
            await bind(j2,SIG1)
            await p2.reload()
            status=await receipt(p2)
            await status.get_by_role('button',name='一键签署确认',exact=True).click()
            await p2.get_by_role('alertdialog').get_by_role('button',name='确认签署',exact=True).click()
            await expect(status).to_contain_text('使用本人手写签名签署')
            # 4. 管理员之后更换签名，不影响已签署的选票
            await bind(j2,SIG2)
            b2=await my_ballot(p2)
            assert b2[0]['signature_data']==SIG1 and b2[0]['signed_at'],b2
            await p2.reload()
            await expect(await receipt(p2)).to_contain_text('使用本人手写签名签署')
            report['checks'].append('未绑定签名时无授权选项且照常提交，直接签署被拒；绑定后可补签；更换签名不改已签选票')
            for jp in (p0,p1,p2):
                assert await jp.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth')
            ballots=(await api(page,'ballots?select=judge_id,signed_at&session_id=eq.'+sid))['data']
            assert len(ballots)==3 and all(x['signed_at'] for x in ballots),ballots
            report['checks'].append('管理员看到3张选票均已签署；电脑与iPad尺寸无水平溢出')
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
