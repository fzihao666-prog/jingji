import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

// 仅使用本地前端及合成测试数据，所有业务请求均由浏览器拦截。
const output = process.argv[2] || 'node_modules/.vite/ability-layout';
await mkdir(output, { recursive: true });
const fields = [
  ['体脂率','%',''], ['纵跳','cm','CMJ'], ['无氧功率','W/kg',''], ['专项航速','m/s',''],
  ['VO2Max','ml/kg/min',''], ['深蹲','kg','实测1RM'], ['俯卧支撑','秒','平板支撑'],
  ['引体向上','次','有效完成次数'],
].map(([label,unit,protocol],i)=>({key:String(i),label,unit,protocol,value:null}));
const server = await createServer({
  plugins:[{name:'layout-fixture',resolveId(id){if(id==='/layout-react.js')return id},load(id){if(id==='/layout-react.js')return "export {createElement} from 'react'; export {createRoot} from 'react-dom/client';"}}],
  configFile:false, envFile:false, server:{host:'127.0.0.1',port:0,hmr:false},
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH ||
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  for (const width of [1440,390,320]) {
    const page = await browser.newPage({viewport:{width,height:width>600?900:740},reducedMotion:'reduce'});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)});
    await page.route('**/api/**',async route=>{
      const url = new URL(route.request().url());
      const special = url.searchParams.get('kind')==='special';
      const items = special ? [{...fields[0], label:'2000米测功仪',unit:'s',protocol:'陆上测功仪常规测试'}, ...fields.slice(1)] : fields;
      if (url.pathname.includes('/results/')) {
        return route.fulfill({json:{token:'fixture',fields:items,multipleAttempts:special}});
      }
      const dimensions=items.map((field,i)=>({name:field.label,score:null,validCount:0,metrics:[{
        ...field,code:field.key,side:'center',status:'unmeasured',score:null,
        standard:{label:'未配置',value:null,unit:field.unit,token:'fixture'},
      }]}));
      return route.fulfill({json:{teamId:1,canEdit:true,canEditStandards:true,catalog:[],models:[],selectedId:null,
        defaultModel:{name:special?'专项能力模型':'默认八维能力模型'},result:{dimensions,beforeDimensions:dimensions}}});
    });
    await page.route('**/layout.html',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>
      <html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <body><main class="personal-page" style="max-width:1120px;margin:auto;padding:12px"><div id="cards" class="functional-test-grid"></div></main>
      <script type="module">
        import '/src/styles.css';
        import { createElement as h } from '/layout-react.js';
        import { createRoot } from '/layout-react.js';
        const {AthleteAbilityCard} = await import('/src/components/AthleteAbilityCard.tsx');
        createRoot(document.querySelector('#cards')).render(['fitness','special'].map(kind=>
          h('div',{className:'personal-ability-slot',key:kind},h(AthleteAbilityCard,{
            kind,profile:true,athleteId:1,teamId:1,from:'2026-01-01',to:'2026-12-31'
          }))));
      </script></body></html>`}));
    await page.goto(server.resolvedUrls.local[0]+'layout.html');
    await page.getByRole('button',{name:'录入测试结果'}).first().waitFor();
    await page.locator('.ability-radar-result canvas, .ability-radar-result svg').first().waitFor();
    await page.evaluate(()=>document.fonts.ready);
    const cards=page.locator('.personal-ability-card');
    await cards.first().screenshot({path:output+'/radar-'+width+'.png'});
    for(const [index,kind] of ['fitness','special'].entries()){
      const card=cards.nth(index);
      await card.getByRole('button',{name:'录入测试结果'}).click();
      const dialog=page.getByRole('dialog',{name:'录入测试结果'});
      await dialog.getByRole('spinbutton',{name:/引体向上/}).waitFor();
      await dialog.screenshot({path:output+'/'+kind+'-'+width+'.png'});
      console.log(width,kind,await dialog.evaluate(d=>[d.clientWidth,d.clientHeight,getComputedStyle(d.querySelector('fieldset')).display]));
      await dialog.getByRole('button',{name:'取消',exact:true}).click();
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
