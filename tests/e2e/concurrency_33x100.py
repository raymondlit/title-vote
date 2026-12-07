import asyncio, csv, io, json, os, re, time
from pathlib import Path
from playwright.async_api import async_playwright, expect
WEAK_NETWORK=os.environ.get('STRESS_WEAK_NETWORK')=='1'
ROOT=Path('/tmp/browser/concurrency-33x100-weak' if WEAK_NETWORK else '/tmp/browser/concurrency-33x100')
BASE='http://localhost:8080'
SLUG='e2e_33x100_'+str(int(time.time()))
NAME='E2E并发压力演练大学 '+SLUG
report={'school_slug':SLUG,'weak_network':WEAK_NETWORK,'baseline':{'candidates':100,'quota':70,'judges':33,'expected_items':3300,'expected_recommendations':2310},'login_ms':[],'token_ms':[],'submission_ms':[],'cold_confirmation_ms':[],'detail_requests':[],'rpc_ms':[],'interaction_ms':[],'server_ms':[],'summary_requests':[],'timings_ms':{},'checks':[],'http_errors':[],'page_errors':[], 'phase':'flow','write_dispatch_at':[],'write_finished_at':[],'summary_ms':[],'request_metrics':[]}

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
        # Restore with the app's effective key when the sandbox broker key differs.
        minted=json.loads(Path.home().joinpath('.cache/lovable-auth/session.json').read_text())['session']
        restored=await superpage.evaluate("""async s=>{
          const {supabase}=await import('/src/integrations/supabase/client.ts');
          const r=await supabase.auth.setSession({access_token:s.access_token,refresh_token:s.refresh_token});
          return !r.error && !!r.data.session;
        }""",minted)
        assert restored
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
            t=time.perf_counter()
            await login(page,username,password)
            await page.wait_for_url(re.compile(r'.*/admin(?:/.*)?$'),timeout=30000)
            report['timings_ms']['admin_login']=round((time.perf_counter()-t)*1000,1)
            await page.goto(BASE+'/admin/candidates')
            await expect(page.get_by_role('heading',name='评审对象',exact=True)).to_be_visible()
            candidates=csv_file('candidates.csv',[['姓名','单位','现职称','评审类别','学科小组']]+[[f'候选{i:02d}','演练学院','讲师','副高级','演练学科'] for i in range(1,101)])
            await page.set_input_files('input[type=file]',candidates)
            await expect(page.get_by_text('待导入 100 人',exact=True)).to_be_visible()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 100 位评审对象并自动分组',exact=True)).to_be_visible(timeout=30000)
            await page.goto(BASE+'/admin/judges')
            judges=csv_file('judges.csv',[['姓名','工号','单位','职称','电话'],*[[f'压力评委{i:02}',f'E2E{i:03}','演练学院','教授',''] for i in range(1,34)]])
            await page.set_input_files('input[type=file]',judges)
            await expect(page.get_by_text('待导入 33 人',exact=True)).to_be_visible()
            t=time.perf_counter()
            await page.get_by_role('button',name='确认导入',exact=True).click()
            await expect(page.get_by_text('已导入 33 位评委，全部成功',exact=True)).to_be_visible(timeout=180000)
            report['timings_ms']['judge_import']=round((time.perf_counter()-t)*1000,1)
            creds=[]
            for tr in await page.locator('div.print-area table tbody tr').all():
                vals=await tr.locator('td').all_inner_texts()
                creds.append((vals[2],vals[3]))
            assert len(creds)==33
            await page.get_by_role('button',name='我已保存',exact=True).click()
            await page.goto(BASE+'/admin/rules')
            await page.locator('select').nth(0).select_option(label='副高级')
            await page.locator('input[inputmode=numeric]').nth(0).fill('100')
            await page.locator('input[inputmode=numeric]').nth(1).fill('70')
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
            await expect(page.get_by_text(re.compile('应到评委 33 人 · 已提交 0 人'))).to_be_visible()

            def response_metric(response):
                req=response.request
                elapsed=req.timing.get('responseEnd',-1)
                if '/rpc/get_session_summary' in response.url:
                    report['summary_requests'].append({'at':round(time.perf_counter(),3),'status':response.status,'phase':report['phase']})
                if '/auth/v1/token' in response.url and response.status==200 and elapsed>=0:
                    report['token_ms'].append(round(elapsed,1))
                if req.method=='POST' and 'choices' in (req.post_data or '') and 'expectedUserId' in (req.post_data or ''):
                    if elapsed>=0: report['server_ms'].append(round(elapsed,1))
            page.on('response',response_metric)
            async def diagnose_response(response):
                if response.status < 400 or not response.url.startswith(BASE): return;
                try:
                    body=await response.json()
                    if isinstance(body,dict):
                        report.setdefault('read_error_details',[]).append({'status':response.status,'path':response.url.split('/api/public/sb/')[-1].split('?')[0],'code':body.get('code'),'message':body.get('message')})
                except Exception: pass
            page.on('response',diagnose_response)
            async def finished_metric(req):
                if '/api/public/sb/' in req.url:
                    report['request_metrics'].append({'phase':report['phase'],'path':req.url.split('/api/public/sb/')[-1].split('?')[0],'ms':round(req.timing.get('responseEnd',-1),1)})
                if '/rpc/get_session_summary' in req.url:
                    report['summary_ms'].append(round(req.timing.get('responseEnd',-1),1))
                if '/rpc/get_ballot_items_page' in req.url:
                    report['detail_requests'].append({'phase':report['phase'],'ms':round(req.timing.get('responseEnd',-1),1)})
                if '/auth/v1/token' in req.url and req.timing.get('responseEnd',-1)>=0:
                    response=await req.response()
                    if response and response.status==200: report['token_ms'].append(round(req.timing['responseEnd'],1))
                if req.method=='POST' and 'choices' in (req.post_data or '') and 'expectedUserId' in (req.post_data or ''):
                    if report['phase']=='submit':
                        report['server_ms'].append(round(req.timing['responseEnd'],1))
                        report['write_finished_at'].append(time.perf_counter())
            page.on('requestfinished',finished_metric)
            # 33 independent sessions in one Chromium; keep each page and credentials isolated.
            for i,(user,pw) in enumerate(creds):
                jc=await browser.new_context(viewport={'width':1280,'height':1800} if i%2==0 else {'width':820,'height':1180},has_touch=i%2==1)
                jp=await jc.new_page()
                jp.set_default_timeout(60000)
                jp.on('pageerror',lambda e: report['page_errors'].append(str(e)))
                jp.on('response',lambda r: report['http_errors'].append({'status':r.status,'phase':report['phase'],'path':r.url.split('/api/public/sb/')[-1].split('?')[0]}) if r.status>=400 and r.url.startswith(BASE) else None)
                jp.on('requestfinished',finished_metric)
                jp.on('request',lambda r: report['write_dispatch_at'].append(time.perf_counter()) if report['phase']=='submit' and r.method=='POST' and 'expectedUserId' in (r.post_data or '') and 'choices' in (r.post_data or '') else None)
                jp.on('response',diagnose_response)
                judge_pages.append((jc,jp))
            report['phase']='login'; print('PHASE login',flush=True)
            async def login_one(i):
                user,pw=creds[i]; jp=judge_pages[i][1]
                t=time.perf_counter()
                await login(jp,user,pw)
                await jp.wait_for_url(re.compile(r'.*/vote/[a-f0-9-]+$'),timeout=90000)
                await expect(jp.locator('tr.vote-candidate-row')).to_have_count(100,timeout=90000)
                report['login_ms'].append(round((time.perf_counter()-t)*1000,1))
            t=time.perf_counter()
            results=await asyncio.gather(*[login_one(i) for i in range(33)],return_exceptions=True)
            report['login_failures']=[type(x).__name__ for x in results if isinstance(x,Exception)]
            report['timings_ms']['login_wave']=round((time.perf_counter()-t)*1000,1)
            assert not report['login_failures'], report['login_failures']
            report['session_id']=judge_pages[0][1].url.rsplit('/',1)[-1]
            report['checks'].append('33位评委独立会话同时登录，全部回读100人名单')
            await snap(judge_pages[1][1],'1_ipad_loaded')
            report['phase']='rule-probes'
            probes=await judge_pages[0][1].evaluate("""async sid=>{
              const {supabase}=await import('/src/integrations/supabase/client.ts');
              const c=await supabase.from('candidates').select('id,full_name').order('full_name');
              if(c.error) throw new Error(c.error.message);
              const choices=c.data.map((x,i)=>({candidateId:x.id,choice:i<70?'recommend':'not_recommend'}));
              const extra=choices.map((x,i)=>i===70?{...x,choice:'recommend'}:x);
              const outputs=[];
              for(const invalid of [extra,choices.slice(0,99)]){
                const r=await supabase.rpc('submit_ballot',{_session_id:sid,_choices:invalid});
                outputs.push({code:r.error?.code ?? null,accepted:!!r.data});
              }
              const b=await supabase.from('ballots').select('id');
              if(b.error) throw new Error(b.error.message);
              return {outputs,ballots:b.data.length};
            }""",report['session_id'])
            assert probes=={'outputs':[{'code':'P0001','accepted':False},{'code':'P0001','accepted':False}],'ballots':0},probes
            report['rule_probes']=probes
            report['checks'].append('服务端71人超额及缺1人表态整票拒绝，选票写入0')
            report['phase']='decisions'; print('PHASE decisions',flush=True)
            async def decide_one(i):
                jp=judge_pages[i][1]
                # Actual button clicks/taps, no direct state or draft injection.
                for n in range(1,71):
                    b=jp.get_by_role('row',name=f'候选{n:02d}，未表态',exact=True).get_by_role('button',name='推荐',exact=True)
                    t=time.perf_counter()
                    await (b.tap() if i%2 else b.click())
                    await expect(jp.get_by_role('row',name=f'候选{n:02d}，推荐',exact=True)).to_have_count(1)
                    report['interaction_ms'].append(round((time.perf_counter()-t)*1000,1))
                await expect(jp.get_by_text('表态完成 70/100',exact=True)).to_be_visible()
                if i==0:
                    await jp.get_by_role('row',name='候选71，未表态',exact=True).get_by_role('button',name='推荐',exact=True).click()
                    await expect(jp.get_by_role('alertdialog')).to_contain_text('超出名额')
                    await jp.get_by_role('button',name='取消本次选择',exact=True).click()
                    report['checks'].append('71人超额推荐拦截通过')
                await jp.get_by_role('button',name=re.compile('剩余 30 人全部设为')).click()
                await jp.get_by_role('button',name='确认补齐表态',exact=True).click()
                await expect(jp.get_by_text('表态完成 100/100',exact=True)).to_be_visible()
                if i<2:
                    await jp.wait_for_timeout(400)
                    await jp.reload()
                    await expect(jp.get_by_text('表态完成 100/100',exact=True)).to_be_visible(timeout=90000)
                await jp.get_by_role('button',name='提交表决',exact=True).click()
                await expect(jp.get_by_role('alertdialog')).to_contain_text('本次共推荐 70 人')
            # Six pages interact at once to avoid measuring sandbox CPU exhaustion as device latency.
            t=time.perf_counter()
            sem=asyncio.Semaphore(6)
            async def paced_decide(i):
                async with sem: await decide_one(i)
            results=await asyncio.gather(*[paced_decide(i) for i in range(33)],return_exceptions=True)
            report['decision_failures']=[type(x).__name__ for x in results if isinstance(x,Exception)]
            report['timings_ms']['decision_wave']=round((time.perf_counter()-t)*1000,1)
            assert not report['decision_failures'],report['decision_failures']
            report['checks'].append('33人真实鼠标/触控70次表态、批量补齐30人，电脑/iPad刷新恢复通过')
            if WEAK_NETWORK:
                for i in [0,1]: await judge_pages[i][0].set_offline(True)
                lost_response={'injected':False}
                async def lose_committed_response(route):
                    req=route.request
                    if not lost_response['injected'] and req.method=='POST' and 'expectedUserId' in (req.post_data or '') and 'choices' in (req.post_data or ''):
                        upstream=await route.fetch()
                        assert upstream.status==200
                        lost_response['injected']=True
                        report['lost_response_injected']=True
                        await route.abort('connectionreset')
                    else: await route.continue_()
                await judge_pages[2][1].route('**/*',lose_committed_response)
            report['phase']='submit'; print('PHASE submit',flush=True)
            submit_times=[]
            async def submit_one(i):
                jp=judge_pages[i][1]
                t=time.perf_counter(); submit_times.append(t)
                await jp.get_by_role('button',name='确认提交',exact=True).click(timeout=90000)
                if WEAK_NETWORK and i in [0,1]:
                    await expect(jp.get_by_role('region',name='选票提交状态')).to_contain_text('尚未计入结果')
                    await snap(jp,f'offline_queue_{i}')
                    await jp.wait_for_timeout(2000)
                    await judge_pages[i][0].set_offline(False)
                await expect(jp.get_by_role('heading',name='表决确认单',exact=True)).to_be_visible(timeout=120000)
                await expect(jp.get_by_text('已提交成功，服务器已确认，表决内容不可更改。',exact=True)).to_be_visible()
                await expect(jp.get_by_text('已提交成功，服务器已确认，表决内容不可更改。',exact=True)).to_be_in_viewport()
                await expect(jp.locator('.print-area tbody tr')).to_have_count(100)
                assert await jp.locator('.print-area tbody tr td:last-child').all_inner_texts()==['推荐']*70+['不推荐']*30
                report['submission_ms'].append(round((time.perf_counter()-t)*1000,1))
            t=time.perf_counter()
            results=await asyncio.gather(*[submit_one(i) for i in range(33)],return_exceptions=True)
            report['submit_failures']=[type(x).__name__ for x in results if isinstance(x,Exception)]
            report['timings_ms']['submit_wave']=round((time.perf_counter()-t)*1000,1)
            report['timings_ms']['submit_start_spread']=round((max(submit_times)-min(submit_times))*1000,1)
            report['ui_flow_passed']=not report['submit_failures']
            if WEAK_NETWORK:
                assert report.get('lost_response_injected')
                report['checks'].append('2台设备断网确认后联网自动提交；1台服务器成功响应丢失自动核对恢复，最终每人仅1票')
            report['observed_ui_confirmations_per_second']=round(33/(report['timings_ms']['submit_wave']/1000),2)
            await expect(page.get_by_text(re.compile('应到评委 33 人 · 已提交 33 人'))).to_be_visible(timeout=60000)
            report['timings_ms']['admin_catchup_after_wave']=round((time.perf_counter()-t)*1000-report['timings_ms']['submit_wave'],1)
            starts=report['write_dispatch_at']; ends=report['write_finished_at']
            report['timings_ms']['write_dispatch_spread']=round((max(starts)-min(starts))*1000,1) if starts else None
            report['observed_write_ack_tps']=round(33/(max(ends)-min(starts)),2) if ends and starts else None
            await snap(page,'2_admin_results')
            await snap(judge_pages[1][1],'3_ipad_confirmation')
            report['checks'].append('管理端自动显示33/33；确认单成功数量另见submission_ms')
            assert not [r for r in report['detail_requests'] if r['phase']=='submit'], '提交成功后不应整页重载明细'
            report['phase']='cold-confirmation'; print('PHASE cold-confirmation',flush=True)
            async def cold_confirmation(i):
                jp=judge_pages[i][1]
                t=time.perf_counter()
                await jp.reload()
                await expect(jp.get_by_text('已提交成功，服务器已确认，表决内容不可更改。',exact=True)).to_be_visible(timeout=120000)
                await expect(jp.locator('.print-area tbody tr')).to_have_count(100,timeout=120000)
                assert await jp.locator('.print-area tbody tr td:last-child').all_inner_texts()==['推荐']*70+['不推荐']*30
                report['cold_confirmation_ms'].append(round((time.perf_counter()-t)*1000,1))
            results=await asyncio.gather(*[cold_confirmation(i) for i in range(33)],return_exceptions=True)
            report['cold_failures']=[type(x).__name__ for x in results if isinstance(x,Exception)]
            assert not report['cold_failures'],report['cold_failures']
            report['checks'].append('33位评委同时刷新，真实权限分页重读确认单全部100项/70推荐一致')
            await snap(judge_pages[1][1],'4_cold_ipad_confirmation')

            # Controlled read failure: success remains visible and voting cannot reopen.
            report['phase']='injected-read-failure'
            fault_page=judge_pages[0][1]
            async def fail_details(route):
                await route.fulfill(status=503,content_type='application/json',body=json.dumps({'code':'TEST_ONLY','message':'测试注入短暂读取失败'}))
            await fault_page.route('**/rpc/get_ballot_items_page',fail_details)
            await fault_page.reload()
            await expect(fault_page.get_by_text('已提交成功，服务器已确认，表决内容不可更改。',exact=True)).to_be_visible(timeout=60000)
            await expect(fault_page.get_by_role('button',name='重试加载确认单',exact=True)).to_be_visible(timeout=60000)
            await expect(fault_page.get_by_role('button',name='提交表决',exact=True)).to_have_count(0)
            await snap(fault_page,'5_read_failure_receipt_retained')
            await fault_page.unroute('**/rpc/get_ballot_items_page',fail_details)
            await fault_page.get_by_role('button',name='重试加载确认单',exact=True).click()
            await expect(fault_page.locator('.print-area tbody tr')).to_have_count(100,timeout=60000)
            await snap(fault_page,'6_read_retry_restored')
            report['checks'].append('注入读取503后仍显示服务器提交成功、不再开放投票，重试确认单恢复')
            report['phase']='verification'
            # RLS-protected reads through the app client; page items with the shared helper.
            verification=await page.evaluate("""async sid=>{
              const {supabase}=await import('/src/integrations/supabase/client.ts');
              const {fetchAllBallotItems}=await import('/src/lib/rounds.ts');
              const b=await supabase.from('ballots').select('id,judge_id').eq('session_id',sid);
              if(b.error) throw new Error(b.error.message);
              const items=await fetchAllBallotItems(supabase,b.data.map(x=>x.id));
              const s=await supabase.rpc('get_session_summary',{_session_id:sid});
              if(s.error) throw new Error(s.error.message);
              const all=await supabase.from('ballots').select('id',{count:'exact',head:true});
              if(all.error) throw new Error(all.error.message);
              const cross=await supabase.rpc('get_ballot_items_page',{_ballot_ids:['5bf8899b-f41d-4414-8a34-81d13a0529ac'],_offset:0});
              if(cross.error) throw new Error(cross.error.message);
              return {adminVisibleBallots:all.count,adminCrossSchoolItems:cross.data.length,ballotIds:b.data.map(x=>x.id),ballots:b.data.length,judges:new Set(b.data.map(x=>x.judge_id)).size,items:items.length,recommendations:items.filter(x=>x.choice==='recommend').length,
              perBallot:b.data.map(x=>({items:items.filter(y=>y.ballot_id===x.id).length,recommendations:items.filter(y=>y.ballot_id===x.id&&y.choice==='recommend').length})),summary:s.data};
            }""",report['session_id'])
            report['verification']={k:v for k,v in verification.items() if k!='summary'}
            assert verification['ballots']==33 and verification['judges']==33
            assert verification['items']==3300 and verification['recommendations']==2310
            summary=verification['summary']
            report['summary_verification']=summary
            assert len(summary['ballots'])==33 and len(summary['counts'])==100
            assert sum(x['recommend'] for x in summary['counts'])==2310
            assert sum(x['not_recommend'] for x in summary['counts'])==990
            assert verification['adminVisibleBallots']==33 and verification['adminCrossSchoolItems']==0
            assert all(x=={'items':100,'recommendations':70} for x in verification['perBallot'])
            isolation=await judge_pages[0][1].evaluate("""async ids=>{
              const {supabase}=await import('/src/integrations/supabase/client.ts');
              const r=await supabase.rpc('get_ballot_items_page',{_ballot_ids:ids,_offset:0});
              if(r.error) throw new Error(r.error.message);
              return {items:r.data.length,ballots:new Set(r.data.map(x=>x.ballot_id)).size};
            }""",verification['ballotIds'])
            assert isolation=={'items':100,'ballots':1},isolation
            cross_school=await judge_pages[0][1].evaluate("""async ()=>{
              const {supabase}=await import('/src/integrations/supabase/client.ts');
              const r=await supabase.rpc('get_ballot_items_page',{_ballot_ids:['5bf8899b-f41d-4414-8a34-81d13a0529ac'],_offset:0});
              if(r.error) throw new Error(r.error.message);
              return r.data.length;
            }""")
            assert cross_school==0
            report['checks'].append('评委请求全校33张票仅返回本人100项；管理员仅可见本校33票；两角色跨校明细均返回0')
            report['checks'].append('逐票分页回读：33票、3300明细、2310推荐，每票100项/70推荐一致')
            report['phase']='duplicate-reconciliation'
            duplicates=await judge_pages[0][1].evaluate("""async sid=>{
              const {supabase}=await import('/src/integrations/supabase/client.ts');
              const {fetchAllBallotItems}=await import('/src/lib/rounds.ts');
              const {submitBallot}=await import('/src/lib/vote.functions.ts');
              const u=await supabase.auth.getUser();
              if(u.error || !u.data.user) throw new Error('test session unavailable');
              const b=await supabase.from('ballots').select('id').eq('session_id',sid).single();
              if(b.error) throw new Error(b.error.message);
              const items=await fetchAllBallotItems(supabase,[b.data.id]);
              const data={sessionId:sid,expectedUserId:u.data.user.id,choices:items.map(x=>({candidateId:x.candidate_id,choice:x.choice}))};
              const same=await Promise.all([submitBallot({data}),submitBallot({data})]);
              const different=await submitBallot({data:{...data,choices:data.choices.map((x,i)=>i===0?{...x,choice:x.choice==='recommend'?'not_recommend':'recommend'}:x)}});
              const after=await fetchAllBallotItems(supabase,[b.data.id]);
              return {same:same.map(x=>({status:x.status,ballotMatches:x.ballotId===b.data.id})),different:different.status,unchanged:JSON.stringify(after)===JSON.stringify(items)};
            }""",report['session_id'])
            assert duplicates=={'same':[{'status':'accepted','ballotMatches':True},{'status':'accepted','ballotMatches':True}],'different':'rejected','unchanged':True},duplicates
            report['duplicate_verification']=duplicates
            report['checks'].append('并发重发同票回读原回执，不同内容拒绝且原100项未覆盖')
            report['phase']='verified'
            assert not report['page_errors']
            report['data_verified']=True
            real_errors=[e for e in report['http_errors'] if e['phase'] not in ['injected-read-failure','rule-probes']]
            report['recovered_login_rate_limits']=[e for e in real_errors if e['phase']=='login' and e['status']==429 and 'auth/v1/token' in e['path']]
            report['clean_http_run']=not real_errors
            # Recoverable login throttling is reported, never hidden; any recovered
            # ballot/read failure still fails the run even when the final UI recovers.
            report['passed']=report['ui_flow_passed'] and not [e for e in real_errors if e not in report['recovered_login_rate_limits']]
            def stats(values):
                s=sorted(values)
                return {'count':len(s),'median':(s[(len(s)-1)//2]+s[len(s)//2])/2 if s else None,'p95':s[min(len(s)-1,__import__("math").ceil(len(s)*.95)-1)] if s else None,'max':max(s) if s else None}
            for key in ['login_ms','token_ms','submission_ms','cold_confirmation_ms','server_ms','interaction_ms','summary_ms']:
                report[key+'_stats']=stats(report[key])
            report['cold_detail_ms_stats']=stats([x['ms'] for x in report['detail_requests'] if x['phase']=='cold-confirmation'])
            assert report['passed'], 'real HTTP errors or failed confirmations must fail the test'
        except Exception as e:
            report['failure']=type(e).__name__
            if 'jp' in locals() and '/vote/' in jp.url:
                print('JUDGE FAILURE URL:',jp.url)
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
            # A failed confirmation read does not prove a missing ballot; check writes before cleanup.
            if 'page' in locals() and report.get('session_id'):
                try:
                    report['pre_cleanup_ballots']=await page.evaluate("""async sid=>{
                      const {supabase}=await import('/src/integrations/supabase/client.ts');
                      const r=await supabase.from('ballots').select('id,judge_id').eq('session_id',sid);
                      return {count:r.data?.length ?? null,uniqueJudges:r.data?new Set(r.data.map(b=>b.judge_id)).size:null,errorCode:r.error?.code ?? null};
                    }""",report['session_id'])
                except Exception as e: report['pre_cleanup_check_error']=type(e).__name__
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
            print(json.dumps({k:v for k,v in report.items() if not isinstance(v,list) or k in ['checks','http_errors','page_errors']},ensure_ascii=False,indent=2),flush=True)
            await browser.close()

ROOT.mkdir(parents=True,exist_ok=True)
asyncio.run(main())
