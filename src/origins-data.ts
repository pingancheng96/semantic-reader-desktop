export type Origins={sense_id:string;etymology:string;mnemonic:string};
export type OriginsFields={id?:string;sense_id?:string;sense_etymology?:string|null;sense_mnemonic?:string|null};
export function originsFrom(value:OriginsFields):Origins|undefined {
  const sense_id=value.sense_id || value.id;
  if(!sense_id || typeof value.sense_etymology!=='string' || typeof value.sense_mnemonic!=='string')return;
  return {sense_id,etymology:value.sense_etymology,mnemonic:value.sense_mnemonic};
}
