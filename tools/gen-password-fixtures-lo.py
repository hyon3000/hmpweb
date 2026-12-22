# Fixture generator (python3 with LibreOffice UNO): writes plain.docx/.xlsx/.odt and real LibreOffice-encrypted enc.doc/.xls/.odt/.ods (password s3cret!).
# Usage: python3 tools/gen-password-fixtures-lo.py OUTDIR LO_PROFILE_DIR
import uno, sys, time, os, subprocess
from com.sun.star.beans import PropertyValue
def pv(n,v):
    p=PropertyValue();p.Name=n;p.Value=v;return p
out=sys.argv[1]
profile=sys.argv[2]
proc=subprocess.Popen(['taskset','-c','0-15','nice','-n','10','soffice','--headless','--norestore','-env:UserInstallation=file://'+profile+'','--accept=socket,host=localhost,port=2002;urp;'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
ctx=None
for i in range(60):
    try:
        local=uno.getComponentContext();res=local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver',local)
        ctx=res.resolve('uno:socket,host=localhost,port=2002;urp;StarOffice.ComponentContext');break
    except Exception: time.sleep(1)
smgr=ctx.ServiceManager;desk=smgr.createInstanceWithContext('com.sun.star.frame.Desktop',ctx)
PW='s3cret!'
marker={'w':'HMPWORD','c':'HMPCELL','i':'HMPSLIDE'}
def conv(kind,text,jobs):
    url={'w':'private:factory/swriter','c':'private:factory/scalc','i':'private:factory/simpress'}[kind]
    doc=desk.loadComponentFromURL(url,'_blank',0,(pv('Hidden',True),))
    if kind=='w': doc.Text.setString(text)
    elif kind=='c':
        sh=doc.Sheets.getByIndex(0);sh.getCellByPosition(0,0).setString(text);sh.getCellByPosition(1,0).setValue(12345)
    else:
        pg=doc.DrawPages.getByIndex(0);s=doc.createInstance('com.sun.star.drawing.TextShape');pg.add(s);s.setSize(uno.createUnoStruct('com.sun.star.awt.Size',20000,5000));s.setString(text)
    for name,flt in jobs:
        for pwd in ([PW] if True else []):
            try:
                doc.storeToURL('file://'+os.path.join(out,name),(pv('FilterName',flt),pv('Password',pwd)))
                print('ok',name)
            except Exception as e: print('FAIL',name,e)
    doc.close(True)
def conv2(kind,text,jobs):
    url={'w':'private:factory/swriter','c':'private:factory/scalc'}[kind]
    doc=desk.loadComponentFromURL(url,'_blank',0,(pv('Hidden',True),))
    if kind=='w': doc.Text.setString(text)
    else: doc.Sheets.getByIndex(0).getCellByPosition(0,0).setString(text)
    for name,flt,pwd in jobs:
        props=(pv('FilterName',flt),)+((pv('Password',pwd),) if pwd else ())
        doc.storeToURL('file://'+os.path.join(out,name),props); print('ok',name)
    doc.close(True)
conv2('w','Hello secret world HMPWORD',[('plain.docx','MS Word 2007 XML',None),('enc.doc','MS Word 97',PW),('enc.odt','writer8',PW),('plain.odt','writer8',None)])
conv2('c','HMPCELL',[('plain.xlsx','Calc MS Excel 2007 XML',None),('enc.xls','MS Excel 97',PW),('enc.ods','calc8',PW)])
try: desk.terminate()
except Exception: pass
proc.wait(timeout=30)
