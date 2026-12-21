import {expect, it} from 'vitest';
import {readFileSync, realpathSync} from 'node:fs';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import postcss from 'postcss';
import tailwind from 'tailwindcss';

it.runIf(process.env.AB_THEME_BROWSER === '1')('resolves Auto, persists explicit choices, and themes NativeWind, RN Web and HTML controls', async () => {
  const contents = `import {createRoot} from 'react-dom/client';
    import {Text,View} from 'react-native';
    import {ThemeSelector} from './apps/dashboard/src/Theme';
    import {History} from './apps/dashboard/src/History';
    import {ChatBubble} from './apps/dashboard/src/ChatBubble';
    createRoot(document.getElementById('root')).render(<View className="bg-[#111111]">
      <nav className="quick-links"><ThemeSelector/><a href="#/home">Home</a></nav>
      <View className="bg-neutral-900"><Text className="text-white">Heading</Text>
      <Text className="text-amber-300">Waiting for review</Text>
      <Text className="text-neutral-400">{'project'.repeat(50)}</Text></View>
      <ChatBubble><Text className="text-neutral-100">Incoming</Text></ChatBubble>
      <History/>
      <button style={{transitionDuration:'2s'}}>Sample</button>
    </View>);`;
  const compiled = await postcss([tailwind({content:[{raw:contents,extension:'tsx'}]})])
    .process(readFileSync('apps/dashboard/global.css','utf8'), {from:undefined});
  const bundle = await build({
    stdin:{contents, loader:'tsx', resolveDir:process.cwd()}, outdir:'unused', write:false,
    nodePaths:[realpathSync('node_modules')], bundle:true, alias:{'react-native':'react-native-web'},
    resolveExtensions:['.web.tsx','.web.ts','.web.js','.tsx','.ts','.js','.json'],
    jsx:'automatic', jsxImportSource:'nativewind', define:{'process.env.NODE_ENV':'"production"',__DEV__:'false'},
  });
  const browser = await chromium.launch({executablePath:process.env.AB_BROWSER_BIN});
  try {
    const page = await browser.newPage({viewport:{width:320,height:700}, colorScheme:'light', reducedMotion:'reduce'});
    page.setDefaultTimeout(3000);
    const errors:string[] = [];
    page.on('pageerror',e => errors.push(e.message));
    await page.route('**/*',route => route.fulfill({contentType:'text/html', body:'<div id="root"></div>'}));
    async function mount() {
      await page.goto('http://dashboard.invalid/');
      await page.addStyleTag({content:compiled.css});
      await page.addStyleTag({content:bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text});
      await page.addScriptTag({content:bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text});
    }
    await mount();
    const picker = page.getByRole('combobox',{name:'Theme'});
    const theme = (value:string) => page.locator('html[data-bridge-theme="'+value+'"]').waitFor();
    await theme('light');
    expect(await picker.inputValue()).toBe('auto');
    await page.keyboard.press('Tab');
    expect(await picker.evaluate(e => document.activeElement === e && getComputedStyle(e).outlineWidth === '3px')).toBe(true);
    expect(await page.getByText('Sample').evaluate(e => parseFloat(getComputedStyle(e).transitionDuration))).toBeLessThan(.001);
    const colors = (text:string) => page.getByText(text,{exact:true}).evaluate(e =>
      [getComputedStyle(e).color, getComputedStyle(e.parentElement!).backgroundColor]);
    expect(await colors('Heading')).toEqual(['rgb(25, 34, 49)','rgb(255, 255, 255)']);
    expect((await colors('Waiting for review'))[0]).toBe('rgb(129, 64, 0)');
    expect(await colors('Incoming')).toEqual(['rgb(25, 34, 49)','rgb(237, 242, 247)']);
    expect((await colors('All history'))[0]).toBe('rgb(25, 34, 49)');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({width:640,height:800});
    await page.evaluate(() => {document.documentElement.style.zoom = '2';});
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await picker.press('Alt+ArrowDown');
    await page.keyboard.press('Escape');
    expect(await picker.evaluate(e => document.activeElement === e)).toBe(true);
    expect(await picker.inputValue()).toBe('auto');
    await page.emulateMedia({colorScheme:'dark'});
    await theme('dark');
    await picker.press('ArrowDown');
    await theme('light');
    expect(await page.evaluate(() => localStorage.getItem('ab-theme'))).toBe('light');
    await mount();
    await theme('light');
    expect(await picker.inputValue()).toBe('light');
    await picker.selectOption('dark');
    await theme('dark');
    expect(await colors('Heading')).toEqual(['rgb(255, 255, 255)','rgb(23, 23, 23)']);
    await page.emulateMedia({colorScheme:'light'});
    expect(await page.locator('html').getAttribute('data-bridge-theme')).toBe('dark');
    await picker.selectOption('auto');
    await theme('light');
    expect(await page.evaluate(() => localStorage.getItem('ab-theme'))).toBeNull();
    await page.evaluate(() => {Storage.prototype.setItem = () => {throw new Error('blocked');};});
    await picker.selectOption('dark');
    await theme('dark');
    await page.getByText('This tab only').waitFor();
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
},30000);
