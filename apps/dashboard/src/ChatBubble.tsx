import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** Adapted from George Fean's MIT react-native-chat-bubble. See LICENSE.chat-bubble. */
export function ChatBubble({children,own=false,system=false}:PropsWithChildren<{own?:boolean;system?:boolean}>) {
 const color=system?'#1d1d1d':own?'#e5e5e5':'#303030';
 const path=own?'M48,35c-7-4-6-8.75-6-17.5C28,17.5,29,35,48,35z':'M38.484,17.5c0,8.75,1,13.5-6,17.5C51.484,35,52.484,17.5,38.484,17.5z';
 return <View className={`mb-5 w-full ${system?'items-center':own?'items-end':'items-start'}`}>
  <View style={{backgroundColor:color,maxWidth:680,width:'90%',borderRadius:18,borderWidth:1,borderColor:system?'#3f3f3f':color,padding:16}}>{children}</View>
  {!system&&<View style={{position:'absolute',bottom:0,...(own?{right:-3}:{left:-3})}}><Svg width={16} height={18} viewBox="32.485 17.5 15.515 17.5"><Path d={path} fill={color}/></Svg></View>}
 </View>;
}
