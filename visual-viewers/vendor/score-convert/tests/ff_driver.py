import json, os, subprocess, time, shutil, base64, websocket
FF=os.environ.get('HMP_FIREFOX','firefox')
class FFox:
    def __init__(self, port, prof):
        self.prof=prof; self.port=port; shutil.rmtree(prof,ignore_errors=True); os.makedirs(prof)
        open(prof+'/user.js','w').write('user_pref("datareporting.policy.dataSubmissionEnabled", false);\nuser_pref("browser.shell.checkDefaultBrowser", false);\n')
        self.p=subprocess.Popen(['taskset','-c','0-2','nice','-n','19',FF,'--headless','--no-remote','--profile',prof,'--remote-debugging-port',str(port),'about:blank'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        end=time.time()+60
        while True:
            try: self.ws=websocket.create_connection('ws://127.0.0.1:%d/session'%port,timeout=600,suppress_origin=True); break
            except Exception:
                if time.time()>end: raise
                time.sleep(0.5)
        self.n=0; self.logs=[]
        self.cmd('session.new',{'capabilities':{}})
        self.ctx=self.cmd('browsingContext.getTree',{})['contexts'][0]['context']
        self.cmd('session.subscribe',{'events':['log.entryAdded']})
    def _read(self,i):
        while True:
            m=json.loads(self.ws.recv())
            if m.get('type')=='event':
                if m.get('method')=='log.entryAdded': self.logs.append(m['params'])
                continue
            if m.get('id')==i:
                if m.get('type')=='error': raise RuntimeError(json.dumps(m)[:400])
                return m.get('result')
    def cmd(self,m,p): self.n+=1; self.ws.send(json.dumps({'id':self.n,'method':m,'params':p})); return self._read(self.n)
    def go(self,url): return self.cmd('browsingContext.navigate',{'context':self.ctx,'url':url,'wait':'complete'})
    def viewport(self,w,h): self.cmd('browsingContext.setViewport',{'context':self.ctx,'viewport':{'width':w,'height':h}})
    def js(self,expr):
        r=self.cmd('script.evaluate',{'expression':expr,'target':{'context':self.ctx},'awaitPromise':True,'resultOwnership':'none'})
        if r['type']=='exception': raise RuntimeError('JS: '+json.dumps(r.get('exceptionDetails',{}))[:600])
        return r['result'].get('value')
    def J(self,body): return json.loads(self.js('(async()=>{'+body+'})().then(v=>JSON.stringify(v??null))'))
    def shot(self,path):
        r=self.cmd('browsingContext.captureScreenshot',{'context':self.ctx}); open(path,'wb').write(base64.b64decode(r['data']))
    def rss_mb(self):
        tot=0
        def kids(pid):
            out=[pid]
            try:
                for c in open('/proc/%d/task/%d/children'%(pid,pid)).read().split(): out+=kids(int(c))
            except Exception: pass
            return out
        for pid in kids(self.p.pid):
            try:
                for l in open('/proc/%d/status'%pid):
                    if l.startswith('VmRSS'): tot+=int(l.split()[1])
            except Exception: pass
        return tot/1024
    def hwm_mb(self):
        tot=0;mx=0
        def kids(pid):
            out=[pid]
            try:
                for c in open('/proc/%d/task/%d/children'%(pid,pid)).read().split(): out+=kids(int(c))
            except Exception: pass
            return out
        for pid in kids(self.p.pid):
            try:
                for l in open('/proc/%d/status'%pid):
                    if l.startswith('VmHWM'): v=int(l.split()[1]); tot+=v; mx=max(mx,v)
            except Exception: pass
        return round(tot/1024),round(mx/1024)
    def close(self):
        pids=[]
        def kids(pid):
            try:
                for c in open('/proc/%d/task/%d/children'%(pid,pid)).read().split(): pids.extend(kids(int(c))); pids.append(int(c))
            except Exception: pass
            return []
        kids(self.p.pid)
        for pid in pids:
            try: os.kill(pid,15)
            except Exception: pass
        self.p.terminate(); time.sleep(2)
        for pid in pids+[self.p.pid]:
            try: os.kill(pid,9)
            except Exception: pass
        shutil.rmtree(self.prof,ignore_errors=True)
