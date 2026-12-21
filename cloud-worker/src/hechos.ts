/**
 * Hechos ya calculados para la revisión semanal y la revisión de lo que escribe el modelo.
 *
 * Por qué: en las revisiones reales el modelo mezcló números ("Caminaste 6 veces" cuando
 * fueron 4 días y 6 era la racha de semanas), le pegó sensaciones a la actividad equivocada
 * y cerró con una propuesta distinta de su propia primera sugerencia. Aquí el Worker le da
 * los números ya separados por actividad y, al volver, revisa que el texto cuadre con ellos.
 * Todo sale de lo que mandó la app, así que funciona con cualquier versión de la app.
 */
import type { EntradaRevision, SalidaRevision, Secciones, Sugerencia } from './revision'

export const normal = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function duracion(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const resto = min % 60
  return resto ? `${h} h ${resto} min` : `${h} h`
}

/** Sensaciones contadas por actividad (solo hay si la app mandó registros). */
export function sensacionesPorActividad(e: EntradaRevision): Map<string, Record<string, number>> {
  const m = new Map<string, Record<string, number>>()
  for (const r of e.registros ?? []) {
    if (!r.sensacion) continue
    const s = m.get(r.actividadId) ?? {}
    s[r.sensacion] = (s[r.sensacion] ?? 0) + 1
    m.set(r.actividadId, s)
  }
  return m
}

export function textoMeta(m: { nombre: string; meta: number; dias: number }): string {
  const estado = m.dias > m.meta ? 'cumplida de sobra' : m.dias === m.meta ? 'cumplida' : m.dias ? 'a medias' : 'sin registro'
  return `${m.nombre}: ${plural(m.dias, 'día', 'días')} contra la meta de ${m.meta} (${estado})`
}

/**
 * Lo que recibe el modelo: los mismos datos, pero con cada número en su lugar
 * (días por actividad aparte de la racha de semanas) y las sensaciones agrupadas
 * por actividad, para que no tenga que contarlas ni cruzarlas él.
 */
export function entradaParaModelo(e: EntradaRevision) {
  const sens = sensacionesPorActividad(e)
  const hechas = e.actividades.filter((a) => a.veces > 0).sort((a, b) => b.veces - a.veces || b.minutos - a.minutos)
  const sin = e.actividades.filter((a) => a.veces === 0)
  const sensacionesSemana = Object.keys(e.sensaciones).length ? { sensacionesSemana: e.sensaciones } : {}
  return {
    semana: {
      diasConRegistro: e.diasConRegistro,
      ...(e.diasConRegistroAnterior !== undefined ? { diasConRegistroSemanaAnterior: e.diasConRegistroAnterior } : {}),
      ...(e.diasUsandoApp !== undefined ? { diasUsandoApp: e.diasUsandoApp } : {}),
      ...(e.racha !== undefined ? { semanasSeguidasRegistrando: e.racha } : {}),
      ...sensacionesSemana
    },
    actividadesHechas: hechas.map((a) => ({
      id: a.id,
      nombre: a.nombre,
      area: a.area,
      dias: a.veces,
      ...(a.vecesAnterior !== undefined ? { diasSemanaAnterior: a.vecesAnterior } : {}),
      ...(a.minutos ? { tiempo: duracion(a.minutos) } : {}),
      ...(sens.has(a.id) ? { sensaciones: sens.get(a.id) } : {})
    })),
    sinRegistro: sin.map((a) => ({
      id: a.id,
      nombre: a.nombre,
      area: a.area,
      ...(a.vecesAnterior ? { diasSemanaAnterior: a.vecesAnterior } : {})
    })),
    metas: (e.metas ?? []).map(textoMeta),
    ...(e.registros?.length ? { registros: e.registros } : {}),
    ...(e.enfoque ? { enfoque: e.enfoque } : {}),
    ...(e.logros?.length ? { logros: e.logros } : {})
  }
}

// ---------------------------------------------------------------------------
// Revisión del texto

const GENERICAS = new Set(['tiempo', 'algo', 'rico', 'vida', 'personal', 'otra', 'otro', 'otros', 'otras', 'cosas', 'para'])

/** Raíces con las que se reconoce un nombre en el texto ("Caminata" → "camin", que cubre "caminaste"). */
export function raices(nombre: string): string[] {
  return normal(nombre)
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 4 && !GENERICAS.has(p))
    .map((p) => (p.length >= 6 ? p.slice(0, 5) : p))
}

const menciona = (texto: string, rs: string[]) => rs.some((r) => new RegExp(`\\b${r}`).test(texto))

const NUMEROS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10
}
const numero = (t: string) => (/^\d+$/.test(t) ? Number(t) : NUMEROS[t])
const NUM = `(\\d+|${Object.keys(NUMEROS).join('|')})`
const UNIDADES_DIAS = /^(veces|vez|dias|dia|sesiones|sesion)$/
const UNIDADES_SEMANAS = /^(semanas|semana)$/

const numerosEn = (texto: string): number[] =>
  [...normal(texto).matchAll(new RegExp(`\\b${NUM}\\b`, 'g'))].map((m) => numero(m[1])).filter((n) => n !== undefined)

const SENSACIONES: [RegExp, string][] = [
  [/\bcansad|\bcansancio/, 'Cansado'],
  [/\benergi/, 'Con energía'],
  [/\bcontent|\balegr|\bfeliz/, 'Contento'],
  [/\btranquil/, 'Tranquilo'],
  [/\bneutral/, 'Neutral']
]

export interface Problema {
  seccion: keyof Secciones
  indice?: number // en "destacado"
  motivo: string
}

interface Grupo {
  raices: string[]
  ids: string[] // una actividad, o todas las de un área
}

function contexto(e: EntradaRevision) {
  const grupos: Grupo[] = e.actividades.map((a) => ({ raices: raices(a.nombre), ids: [a.id] }))
  const areas = new Map<string, string[]>()
  for (const a of e.actividades) areas.set(a.area, [...(areas.get(a.area) ?? []), a.id])
  for (const [area, ids] of areas) grupos.push({ raices: raices(area), ids })
  const notasDe = new Map<string, string[]>()
  for (const r of e.registros ?? []) if (r.nota) notasDe.set(r.actividadId, [...(notasDe.get(r.actividadId) ?? []), r.nota])
  return { grupos: grupos.filter((g) => g.raices.length), notasDe, sens: sensacionesPorActividad(e) }
}

/**
 * Revisa que los números, las metas, las sensaciones, el cierre y las citas cuadren
 * con lo que mandó la app. Es a propósito permisiva: solo marca lo que se puede
 * comprobar sin dudas, porque una falsa alarma cuesta reescribir una sección buena.
 */
export function revisarSecciones(s: Secciones, sugerencias: Sugerencia[], e: EntradaRevision): Problema[] {
  const { grupos, notasDe, sens } = contexto(e)
  const act = new Map(e.actividades.map((a) => [a.id, a]))
  const problemas: Problema[] = []

  // Números válidos por actividad: sus días, los de la semana anterior, su meta, la sugerencia
  // y cualquier número que él mismo escribió en sus notas de esa actividad.
  const generales = [e.diasConRegistro, e.diasConRegistroAnterior, e.diasUsandoApp].filter((n): n is number => n !== undefined)
  const validosDe = (id: string) => {
    const a = act.get(id)
    const meta = e.metas?.find((m) => m.actividadId === id)
    return new Set([
      a?.veces,
      a?.vecesAnterior,
      meta?.meta,
      ...sugerencias.filter((x) => x.actividadId === id).map((x) => x.veces),
      ...(notasDe.get(id) ?? []).flatMap(numerosEn),
      ...generales
    ])
  }
  const todos = new Set([
    ...e.actividades.flatMap((a) => [a.veces, a.vecesAnterior]),
    ...(e.metas ?? []).flatMap((m) => [m.meta, m.dias]),
    ...sugerencias.map((x) => x.veces),
    ...generales,
    ...(e.logros ?? []).flatMap(numerosEn),
    ...(e.registros ?? []).flatMap((r) => (r.nota ? numerosEn(r.nota) : []))
  ])
  const semanasValidas = new Set([e.racha, ...(e.logros ?? []).flatMap(numerosEn)])

  const revisarNumeros = (texto: string, seccion: keyof Secciones, indice?: number) => {
    for (const frase of normal(texto).split(/[.;:!?]|\bmientras\b/)) {
      const mencionados = grupos.filter((g) => menciona(frase, g.raices)).flatMap((g) => g.ids)
      for (const m of frase.matchAll(new RegExp(`\\b${NUM}\\s+([a-z]+)`, 'g'))) {
        const n = numero(m[1])
        const unidad = m[2]
        if (n === undefined || n < 2) continue // "un día", "una vez": demasiado ambiguo
        if (UNIDADES_SEMANAS.test(unidad)) {
          if (e.racha !== undefined && !semanasValidas.has(n))
            problemas.push({ seccion, indice, motivo: `dice ${n} semanas, pero la racha es de ${e.racha}` })
          continue
        }
        // "tres caminatas": el sustantivo mismo dice de qué actividad habla
        const porNombre = grupos.filter((g) => menciona(unidad, g.raices)).flatMap((g) => g.ids)
        if (!UNIDADES_DIAS.test(unidad) && !porNombre.length) continue
        const ids = porNombre.length ? porNombre : mencionados
        const validos = ids.length ? new Set(ids.flatMap((id) => [...validosDe(id)])) : todos
        if (!validos.has(n)) {
          const nombres = [...new Set(ids.map((id) => act.get(id)?.nombre).filter(Boolean))]
          const real = ids.length === 1 ? ` (fueron ${plural(act.get(ids[0])!.veces, 'día', 'días')})` : ''
          problemas.push({
            seccion,
            indice,
            motivo: `"${m[0]}"${nombres.length ? ` de ${nombres.join(', ')}` : ''} no sale de los datos${real}`
          })
        }
      }
    }
  }
  revisarNumeros(s.titular, 'titular')
  s.destacado.forEach((d, i) => revisarNumeros(d, 'destacado', i))
  revisarNumeros(s.metas, 'metas')
  revisarNumeros(s.sentir, 'sentir')
  revisarNumeros(s.proxima, 'proxima')

  // Metas: cada una con su nombre, sus días y su meta.
  const metasTxt = normal(s.metas)
  for (const m of e.metas ?? []) {
    const nums = new Set(numerosEn(s.metas))
    const diasOk = m.dias === 0 ? /\bningun|\bcero\b|\b0\b/.test(metasTxt) : nums.has(m.dias)
    if (!menciona(metasTxt, raices(m.nombre)) || !nums.has(m.meta) || !diasOk)
      problemas.push({ seccion: 'metas', motivo: `falta "${textoMeta(m)}"` })
  }

  // Sensaciones: si una frase liga una actividad con una sensación, esa actividad tuvo que tenerla.
  if (e.registros?.length) {
    for (const frase of normal(s.sentir).split(/[.;:,]|\bmientras\b|\bpero\b|\baunque\b/)) {
      const sentidas = SENSACIONES.filter(([re]) => re.test(frase)).map(([, nombre]) => nombre)
      if (!sentidas.length) continue
      for (const g of grupos) {
        if (!menciona(frase, g.raices)) continue
        const conRegistro = g.ids.filter((id) => (act.get(id)?.veces ?? 0) > 0)
        if (!conRegistro.length) continue // "ejercicio" dicho en general, sin registros de esa actividad
        const tuvo = conRegistro.some((id) => sentidas.some((x) => (sens.get(id)?.[x] ?? 0) > 0))
        if (!tuvo) {
          const nombre = g.ids.length === 1 ? act.get(g.ids[0])!.nombre : g.raices[0]
          const real = conRegistro.flatMap((id) => Object.keys(sens.get(id) ?? {}))
          problemas.push({
            seccion: 'sentir',
            motivo: `liga ${nombre} con ${sentidas.join('/').toLowerCase()}, pero ahí registró ${
              real.length ? [...new Set(real)].join('/').toLowerCase() : 'otra cosa'
            }`
          })
        }
      }
    }
  }

  // Cierre: tiene que hablar de la primera sugerencia, que es la que la app ofrece primero.
  const primera = sugerencias[0] && act.get(sugerencias[0].actividadId)
  if (primera && !menciona(normal(s.proxima), raices(primera.nombre)))
    problemas.push({ seccion: 'proxima', motivo: `no habla de ${primera.nombre}, la primera sugerencia` })

  // Citas: lo que va entre comillas tiene que estar en sus notas (o ser el nombre de una actividad).
  const notas = normal((e.registros ?? []).map((r) => r.nota ?? '').join(' \n '))
  const nombres = new Set([...e.actividades.map((a) => normal(a.nombre)), ...e.actividades.map((a) => normal(a.area))])
  const limpia = (t: string) => normal(t).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
  const notasLimpias = limpia(notas)
  const revisarCitas = (texto: string, seccion: keyof Secciones, indice?: number) => {
    for (const m of texto.matchAll(/«([^»]+)»|"([^"]+)"|“([^”]+)”/g)) {
      const cita = m[1] ?? m[2] ?? m[3]
      if (nombres.has(normal(cita).trim()) || notasLimpias.includes(limpia(cita))) continue
      problemas.push({ seccion, indice, motivo: `cita algo que no está en sus notas: "${cita}"` })
    }
  }
  revisarCitas(s.titular, 'titular')
  s.destacado.forEach((d, i) => revisarCitas(d, 'destacado', i))
  revisarCitas(s.sentir, 'sentir')
  revisarCitas(s.proxima, 'proxima')

  return problemas
}

/** Mensaje para que el modelo corrija su propia respuesta. */
export const correccion = (problemas: Problema[]) =>
  `Tu respuesta tiene datos que no cuadran con la entrada:\n${problemas
    .map((p) => `- ${p.seccion}${p.indice !== undefined ? ` ${p.indice + 1}` : ''}: ${p.motivo}`)
    .join('\n')}\nCorrígelos usando solo los números de "actividadesHechas", "semana" y "metas", y responde de nuevo el JSON completo.`

// ---------------------------------------------------------------------------
// Reparación: si ni corrigiendo cuadra, la sección que falla se reescribe con lo seguro.

const SENTIR: Record<string, string> = {
  Cansado: 'cansado',
  'Con energía': 'con energía',
  Contento: 'contento',
  Tranquilo: 'tranquilo',
  Neutral: 'neutral'
}

export function metasSeguras(e: EntradaRevision): string {
  if (!e.metas?.length) return ''
  const partes = e.metas.map((m) =>
    m.dias >= m.meta
      ? `${m.nombre} se cumplió, ${plural(m.dias, 'día', 'días')} contra la meta de ${m.meta}`
      : m.dias
        ? `${m.nombre} quedó en ${plural(m.dias, 'día', 'días')} contra la meta de ${m.meta}`
        : `${m.nombre} no lo registramos ningún día; la meta era de ${m.meta}`
  )
  return `${partes.join('; ')}.`
}

export function sentirSeguro(e: EntradaRevision): string {
  const sens = sensacionesPorActividad(e)
  const filas = e.actividades
    .filter((a) => sens.has(a.id))
    .map((a) => {
      const [nombre, n] = Object.entries(sens.get(a.id)!).sort((x, y) => y[1] - x[1])[0]
      return { a, nombre, n }
    })
    .sort((x, y) => y.n - x.n)
    .slice(0, 3)
  if (!filas.length) return ''
  const [primera, ...resto] = filas.map((f) => ({ act: f.a.nombre.toLowerCase(), sens: SENTIR[f.nombre] ?? f.nombre.toLowerCase() }))
  return `Con ${primera.act} te sentiste ${primera.sens}${resto.map((r) => `; con ${r.act}, ${r.sens}`).join('')}.`
}

export function reparar(salida: SalidaRevision, problemas: Problema[], e: EntradaRevision): SalidaRevision {
  if (!salida.secciones) return salida
  const s = { ...salida.secciones, destacado: [...salida.secciones.destacado] }
  const malas = new Set(problemas.map((p) => p.seccion))
  if (malas.has('titular'))
    s.titular = e.logros?.[0] ?? `Registraste algo ${plural(e.diasConRegistro, 'día', 'días')} de la semana.`
  const destacadosMalos = new Set(problemas.filter((p) => p.seccion === 'destacado').map((p) => p.indice))
  s.destacado = s.destacado.filter((_, i) => !destacadosMalos.has(i))
  if (malas.has('metas')) s.metas = metasSeguras(e)
  if (malas.has('sentir')) s.sentir = sentirSeguro(e)
  if (malas.has('proxima')) {
    const primera = salida.sugerencias[0]
    const nombre = primera && e.actividades.find((a) => a.id === primera.actividadId)?.nombre
    s.proxima = nombre ? `Para la próxima: ${nombre}, ${plural(primera.veces, 'vez', 'veces')}. Veamos cómo nos va.` : ''
  }
  return { ...salida, secciones: s, analisis: juntar(s) }
}

export const juntar = (s: Secciones) => [s.titular, ...s.destacado, s.metas, s.sentir, s.proxima].filter(Boolean).join('\n\n')
