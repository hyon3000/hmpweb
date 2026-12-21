// Encoding detection regression tests (text viewer). Run: node visual-viewers/code/tests/encoding.test.mjs
import {detectEncoding} from '../../office-region/text-regions.mjs';
import {sniffEncoding} from '../encoding.mjs';
let fails=0;const ok=(c,m)=>{if(!c){fails++;console.error('FAIL',m)}};
const det=b=>detectEncoding(new File([b],'x.txt'));
const u16=(s,le)=>{const o=new Uint8Array(s.length*2),d=new DataView(o.buffer);for(let i=0;i<s.length;i++)d.setUint16(2*i,s.charCodeAt(i),le);return o};
ok(await det(u16('hello world\nthis is a test\n'.repeat(5),true))==='utf-16le','UTF-16LE without BOM');
ok(await det(u16('hello world\nthis is a test\n'.repeat(5),false))==='utf-16be','UTF-16BE without BOM');
ok(await det(new TextEncoder().encode('안녕하세요 ✓'))==='utf-8','utf-8');
ok(await det(Uint8Array.from(Buffer.from('für über schön Mädchen Größe Straße Käse müde Brücke Vögel können größer','latin1')))==='windows-1252','German Latin-1 must not be taken for GBK/Big5');
ok(await det(Uint8Array.from(Buffer.from('café au lait, déjà vu, où est la fête','latin1')))==='windows-1252','French Latin-1');
// Shift_JIS "こんにちは世界、これはテストです。" repeated
const sjis=Uint8Array.from([0x82,0xb1,0x82,0xf1,0x82,0xc9,0x82,0xbf,0x82,0xcd,0x90,0xa2,0x8a,0x45,0x81,0x41,0x82,0xb1,0x82,0xea,0x82,0xcd,0x83,0x65,0x83,0x58,0x83,0x67,0x82,0xc5,0x82,0xb7,0x81,0x42]);
ok(await det(Uint8Array.from({length:sjis.length*6},(_,i)=>sjis[i%sjis.length]))==='shift_jis','Shift_JIS');
ok(sniffEncoding(Uint8Array.from([0xff,0xfe,0x41,0]),'auto').encoding==='utf-16le','code viewer BOM');
// CP949 text that starts after a long ASCII head (log files)
{const ko=Uint8Array.from([0xbe,0xc8,0xb3,0xe7,0xc7,0xcf,0xbc,0xbc,0xbf,0xe4,0x0a]);const a=new Uint8Array(70000+ko.length*100).fill(0x78);for(let i=0;i<100;i++)a.set(ko,70000+i*ko.length);ok(await det(a)==='euc-kr','CP949 after ASCII head');
 const big=new Uint8Array(400000).fill(0x78);ok(await det(big)==='utf-8','pure ASCII stays utf-8');}
if(fails){console.error(fails+' failed');process.exit(1)}console.log('encoding tests ok');
