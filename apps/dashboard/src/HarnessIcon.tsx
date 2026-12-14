import { Text, View } from 'react-native';
import { icons } from './brand/icons';
const brands:Record<string,{icon:keyof typeof icons;label:string}>={codex:{icon:'openai',label:'Codex'},claude:{icon:'claude',label:'Claude Code'},dsh:{icon:'deepseek',label:'DeepSeek Harness'},antigravity:{icon:'antigravity',label:'Antigravity'},opencode:{icon:'opencode',label:'OpenCode'}};
export function HarnessIcon({agent,size=20}:{agent?:string;size?:number}){
 const brand=agent?brands[agent.toLowerCase()]:undefined;
 return <View style={{width:size,height:size,flexShrink:0,alignItems:'center',justifyContent:'center'}}>{brand?<img src={icons[brand.icon]} alt={brand.label} title={brand.label} width={size} height={size} style={{objectFit:'contain'}}/>:<Text accessibilityLabel="Unknown harness" style={{color:'#a3a3a3',fontSize:size*.7}}>◇</Text>}</View>;
}
