import crypto from 'node:crypto'

export function createWheelConfig(items) {
  if (!Array.isArray(items) || items.length < 2 || items.length > 20) throw new Error('Нужно от 2 до 20 секторов')
  const normalized=items.map((item,i)=>({id:String(item.id ?? i+1),label:String(item.label ?? '').trim().slice(0,60),weight:Number(item.weight ?? 1)}))
  if(normalized.some(x=>!x.label || !Number.isFinite(x.weight) || x.weight<=0)) throw new Error('У каждого сектора должно быть название и положительный вес')
  if(new Set(normalized.map(x=>x.id)).size!==normalized.length) throw new Error('ID секторов должны быть уникальными')
  return normalized
}
export function spinWheel(items, randomBytes=crypto.randomBytes) {
  const config=createWheelConfig(items)
  const total=config.reduce((sum,x)=>sum+x.weight,0)
  if(!Number.isFinite(total) || total<=0) throw new Error('Некорректная сумма весов')
  // Rejection sampling avoids modulo bias; server-side result is authoritative.
  const scale=1_000_000, bound=Math.floor(total*scale)
  if(!Number.isSafeInteger(bound) || bound<=0) throw new Error('Слишком большие веса')
  const limit=Math.floor(0x100000000/bound)*bound
  let value
  do { value=randomBytes(4).readUInt32BE(0) } while(value>=limit)
  let point=(value%bound)/scale
  for(const item of config){point-=item.weight;if(point<0)return {winnerId:item.id,label:item.label,proof:crypto.createHash('sha256').update(`${value}:${item.id}`).digest('hex')}}
  const last=config[config.length-1]; return {winnerId:last.id,label:last.label,proof:crypto.createHash('sha256').update(`${value}:${last.id}`).digest('hex')}
}
