import type { SettingValue } from './provider-settings.mjs';
export type ChatSettingSpec = {key:string; section:string; copy:string; kind:string; default:SettingValue; deferredPaid?:boolean; nullable?:boolean; options?: [string,string][]; min?:number; max?:number; step?:number};
export const chatSettingsCatalog: readonly ChatSettingSpec[];
