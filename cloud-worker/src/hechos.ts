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
export function entradaParaModelo(e: EntradaRevision, historial: NotaPasada[] = []) {
  const sens = sensacionesPorActividad(e)
  const candidatos = candidatosDestacado(e)
  const cambios = cambiosSemanaAnterior(e)
  const hilos = continuaciones(e, historial)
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
    ...(candidatos.length ? { candidatosDestacado: candidatos } : {}),
    ...(cambios.length ? { cambiosSemanaAnterior: cambios } : {}),
    ...(hilos.length ? { continuaciones: hilos } : {}),
    ...(e.registros?.length ? { registros: e.registros } : {}),
    ...(e.enfoque ? { enfoque: e.enfoque } : {}),
    ...(e.logros?.length ? { logros: e.logros } : {})
  }
}

// ---------------------------------------------------------------------------
// Destacados, comparación con la semana anterior y lo que sigue abierto

const TRABAJO = /^trabajo$/
const LOGRO = /\b(termin|acab|empec|empez|retom|volvi|nuev|cree\b|logr|primer|por fin|complet|estren|aprend|rehabilit)/

/**
 * Los registros que más vale la pena contar: el más largo (sin contar el trabajo),
 * los ratos largos, los días enteros y las notas donde terminó, empezó o retomó algo.
 */
export function candidatosDestacado(e: EntradaRevision) {
  const regs = e.registros ?? []
  const largo = Math.max(0, ...regs.filter((r) => !TRABAJO.test(normal(r.area))).map((r) => r.minutos ?? 0))
  return regs
    .map((r, i) => {
      const nota = normal(r.nota ?? '')
      const porque: string[] = []
      let puntos = 0
      if (!TRABAJO.test(normal(r.area)) && r.minutos && r.minutos === largo && largo >= 60) {
        porque.push('lo más largo de la semana')
        puntos += 3
      } else if (r.minutos && r.minutos >= 120) {
        porque.push('un rato largo')
        puntos += 2
      }
      if (/todo el dia/.test(nota)) {
        porque.push('todo el día')
        puntos += 2
      }
      if (LOGRO.test(nota)) {
        porque.push('terminó, empezó o retomó algo')
        puntos += 3
      }
      if (nota.length >= 60) puntos += 1
      if (nota) puntos += 1
      return { r, i, porque, puntos }
    })
    .filter((x) => x.porque.length)
    .sort((a, b) => b.puntos - a.puntos || a.i - b.i)
    .slice(0, 6)
    .map(({ r, porque }) => ({
      dia: r.dia,
      actividad: r.actividad,
      ...(r.minutos ? { tiempo: duracion(r.minutos) } : {}),
      ...(r.nota ? { nota: r.nota } : {}),
      porque: porque.join(', ')
    }))
}

/** "Caminata: 4 días esta semana y 3 la anterior (1 día más)", lo que más cambió primero. */
export function cambiosSemanaAnterior(e: EntradaRevision): string[] {
  if (!e.diasConRegistroAnterior || (e.diasUsandoApp ?? 7) < 7) return []
  const linea = (nombre: string, ahora: number, antes: number) => {
    const d = ahora - antes
    const cambio = d === 0 ? 'igual' : `${plural(Math.abs(d), 'día', 'días')} ${d > 0 ? 'más' : 'menos'}`
    return `${nombre}: ${plural(ahora, 'día', 'días')} esta semana y ${antes} la anterior (${cambio})`
  }
  const filas = e.actividades
    .filter((a) => a.vecesAnterior !== undefined && (a.veces || a.vecesAnterior))
    .sort((a, b) => Math.abs(b.veces - b.vecesAnterior!) - Math.abs(a.veces - a.vecesAnterior!) || b.veces - a.veces)
    .slice(0, 6)
  if (!filas.length) return []
  return [
    linea('Días con algún registro', e.diasConRegistro, e.diasConRegistroAnterior),
    ...filas.map((a) => linea(a.nombre, a.veces, a.vecesAnterior!))
  ]
}

/** Una nota de semanas anteriores (sale del respaldo que la app sube a R2). */
export interface NotaPasada {
  fecha: string
  actividadId: string
  actividad: string
  nota: string
}

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const sumarDias = (fecha: string, n: number) => {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Lunes de la semana revisada, sacado de sus registros. */
export function lunesDeEntrada(e: EntradaRevision): string | null {
  const primera = (e.registros ?? []).map((r) => r.fecha).sort()[0]
  if (!primera) return null
  const dow = (new Date(`${primera}T12:00:00Z`).getUTCDay() + 6) % 7
  return sumarDias(primera, -dow)
}

/** Notas de las `semanas` anteriores a `lunes`, tomadas del respaldo. Lo raro se ignora. */
export function historialDesdeRespaldo(respaldo: unknown, lunes: string, semanas = 6): NotaPasada[] {
  const datos = (respaldo as { datos?: { actividades?: unknown; registros?: unknown } } | null)?.datos
  if (!datos || !Array.isArray(datos.registros)) return []
  const nombres = new Map<string, string>()
  for (const a of Array.isArray(datos.actividades) ? (datos.actividades as Record<string, unknown>[]) : [])
    if (typeof a?.id === 'string' && typeof a?.nombre === 'string') nombres.set(a.id, a.nombre)
  const desde = sumarDias(lunes, -7 * semanas)
  const notas: NotaPasada[] = []
  for (const r of datos.registros as Record<string, unknown>[]) {
    if (!r || typeof r.fecha !== 'string' || !FECHA.test(r.fecha) || r.fecha < desde || r.fecha >= lunes) continue
    if (typeof r.actividadId !== 'string' || typeof r.nota !== 'string' || !r.nota.trim()) continue
    notas.push({ fecha: r.fecha, actividadId: r.actividadId, actividad: nombres.get(r.actividadId) ?? '', nota: r.nota.trim().slice(0, 200) })
  }
  return notas.sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-150)
}

const VACIAS = new Set(
  (
    'para pero como todo toda todos todas mucho mucha muchos muchas poco poca este esta esto estos estas porque aunque ' +
    'cuando donde desde hasta sobre entre tambien nada algo solo casi rato ratito hice hicimos fuimos fueron estuve estuvo ' +
    'estaba tenia tengo tiene ahora otra otro otros otras veces poder quiero queria creo bien bastante mismo misma cosas ' +
    'cosa varias varios sesion sesiones trabaje trabajo hora horas minutos semana nueva nuevo mejor mejore parte partes ' +
    'final dias manana tarde noche luego despues antes siempre ayer pase pasar hacer haciendo mire mira super genial ' +
    'buena bueno buenisima buenisimo interesante gusto dedique realmente basicamente practicamente igual demasiado ' +
    'aqui alla dentro afuera menos mayor menor gran grande nada nunca tanto tanta tantito quede dije dijo ' +
    // palabras de medio o de familia: se repiten sin que sea "lo mismo que sigue abierto"
    'capitulo capitulos temporada libro libros juego juegos serie series pelicula peliculas ninos nino hijos hijo'
  ).split(' ')
)

const palabrasDe = (texto: string, excluir: string[]) =>
  new Set(
    normal(texto)
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length >= 4 && !VACIAS.has(p) && !excluir.some((r) => p.startsWith(r)))
  )

/**
 * Lo que sigue abierto: notas de esta semana que comparten una palabra con notas de
 * semanas anteriores de la misma actividad (un libro, una serie, un proyecto).
 */
export function continuaciones(e: EntradaRevision, historial: NotaPasada[]) {
  if (!historial.length) return []
  type Hilo = { actividad: string; estaSemana: { dia: string; nota: string }[]; antes: Map<string, NotaPasada> }
  const grupos = new Map<string, Hilo>()
  for (const r of e.registros ?? []) {
    if (!r.nota) continue
    const excluir = raices(r.actividad)
    const mias = palabrasDe(r.nota, excluir)
    const previas = historial.filter(
      (h) => h.actividadId === r.actividadId && [...palabrasDe(h.nota, excluir)].some((p) => mias.has(p))
    )
    if (!previas.length) continue
    const g: Hilo = grupos.get(r.actividadId) ?? { actividad: r.actividad, estaSemana: [], antes: new Map() }
    if (!g.estaSemana.some((x) => x.nota === r.nota)) g.estaSemana.push({ dia: r.dia, nota: r.nota })
    for (const h of previas) g.antes.set(`${h.fecha}|${h.nota}`, h)
    grupos.set(r.actividadId, g)
  }
  // Primero lo que avanzó esta semana ("ya casi termino", "retomé") y lo que viene de más semanas.
  const peso = (g: Hilo) =>
    (g.estaSemana.some((x) => LOGRO.test(normal(x.nota)) || /\bcasi\b/.test(normal(x.nota))) ? 10 : 0) +
    new Set([...g.antes.values()].map((h) => lunesDeFecha(h.fecha))).size
  return [...grupos.values()]
    .sort((a, b) => peso(b) - peso(a))
    .slice(0, 4)
    .map((g) => ({
      actividad: g.actividad,
      estaSemana: g.estaSemana.slice(0, 3),
      antes: [...g.antes.values()].slice(-3).map((h) => ({ fecha: h.fecha, nota: h.nota }))
    }))
}

const lunesDeFecha = (fecha: string) => sumarDias(fecha, -((new Date(`${fecha}T12:00:00Z`).getUTCDay() + 6) % 7))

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
const DIFERENCIA = new RegExp(`\\b${NUM}\\s+(?:(dias|dia|veces|vez)\\s+)?(mas|menos)\\b(\\s+que)?`, 'g')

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
  texto?: string // la frase de "destacado" que falló, para la corrección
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
export function revisarSecciones(
  s: Secciones,
  sugerencias: Sugerencia[],
  e: EntradaRevision,
  historial: NotaPasada[] = []
): Problema[] {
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
    ...(e.registros ?? []).flatMap((r) => (r.nota ? numerosEn(r.nota) : [])),
    ...historial.flatMap((h) => numerosEn(h.nota))
  ])
  const semanasValidas = new Set([e.racha, ...(e.logros ?? []).flatMap(numerosEn)])

  const revisarNumeros = (texto: string, seccion: keyof Secciones, indice?: number) => {
    for (const frase of normal(texto).split(/[.;:!?]|\bmientras\b/)) {
      const mencionados = grupos.filter((g) => menciona(frase, g.raices)).flatMap((g) => g.ids)
      // "1 día más que la semana anterior": la diferencia tiene que ser la de esa actividad.
      for (const m of frase.matchAll(DIFERENCIA)) {
        const n = numero(m[1])
        if (n === undefined || (n === 1 && !m[4])) continue // "una vez más" = otra vez
        const mas = m[3] === 'mas'
        const cuadra = (ahora: number, antes: number) => Math.abs(ahora - antes) === n && ahora - antes > 0 === mas
        const candidatas = (mencionados.length ? mencionados : e.actividades.map((a) => a.id))
          .map((id) => act.get(id))
          .filter((a) => a?.vecesAnterior !== undefined)
        if (!candidatas.length && e.diasConRegistroAnterior === undefined) continue // la app no mandó la semana anterior
        const ok =
          candidatas.some((a) => cuadra(a!.veces, a!.vecesAnterior!)) ||
          (e.diasConRegistroAnterior !== undefined && cuadra(e.diasConRegistro, e.diasConRegistroAnterior))
        if (!ok) problemas.push({ seccion, indice, motivo: `"${m[0].trim()}" no cuadra con la semana anterior` })
      }
      for (const m of frase.matchAll(new RegExp(`\\b${NUM}\\s+([a-z]+)`, 'g'))) {
        const n = numero(m[1])
        const unidad = m[2]
        if (n === undefined || n < 2) continue // "un día", "una vez": demasiado ambiguo
        if (/^\s+(mas|menos)\b/.test(frase.slice(m.index! + m[0].length))) continue // ya revisado como diferencia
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
  const notas = normal([...(e.registros ?? []).map((r) => r.nota ?? ''), ...historial.map((h) => h.nota)].join(' \n '))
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

  for (const p of problemas) if (p.seccion === 'destacado' && p.indice !== undefined) p.texto = s.destacado[p.indice]
  return problemas
}

/** Mensaje para que el modelo corrija su propia respuesta. */
export const correccion = (problemas: Problema[]) =>
  `Tu respuesta tiene datos que no cuadran con la entrada:\n${problemas
    .map((p) => `- ${p.texto ? `en «${p.texto}»` : p.seccion}: ${p.motivo}`)
    .join('\n')}\nCorrígelos usando solo los números de "actividadesHechas", "semana", "metas" y "cambiosSemanaAnterior", y responde de nuevo el JSON completo.`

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
