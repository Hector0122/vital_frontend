import { afterEach, describe, expect, it, vi } from 'vitest'
import { entradaParaModelo, reparar, revisarSecciones, sentirSeguro } from '../src/hechos'
import { revisarConGroq, type EntradaRevision, type Secciones, type Sugerencia } from '../src/revision'

/**
 * Semana armada a partir de los errores que se vieron en revisiones reales
 * (con notas inventadas para el test): 4 días de caminata con racha de 6 semanas,
 * meta de Dibujo 2 sin registro, ejercicio "Con energía" y cansancio con el trabajo.
 */
const reg = (fecha: string, dia: string, actividadId: string, actividad: string, area: string, extra = {}) => ({
  fecha,
  dia,
  actividadId,
  actividad,
  area,
  ...extra
})
const semana: EntradaRevision = {
  actividades: [
    { id: 'cam', nombre: 'Caminata', area: 'Bienestar', veces: 4, minutos: 255, vecesAnterior: 3 },
    { id: 'eje', nombre: 'Ejercicio', area: 'Bienestar', veces: 2, minutos: 90, vecesAnterior: 0 },
    { id: 'dib', nombre: 'Dibujo', area: 'Creatividad', veces: 0, minutos: 0, metaAnterior: 2, vecesAnterior: 1 },
    { id: 'bajo', nombre: 'Bajo / música', area: 'Creatividad', veces: 0, minutos: 0, vecesAnterior: 4 },
    { id: 'gnex', nombre: 'Gnex', area: 'Trabajo', veces: 2, minutos: 300, vecesAnterior: 4 },
    { id: 'pel', nombre: 'Películas / series', area: 'Descanso', veces: 2, minutos: 150, vecesAnterior: 1 }
  ],
  sensaciones: { Cansado: 4, 'Con energía': 2, Contento: 1, Neutral: 1 },
  diasConRegistro: 7,
  diasConRegistroAnterior: 7,
  racha: 6,
  diasUsandoApp: 7,
  registros: [
    reg('2026-12-14', 'lunes', 'cam', 'Caminata', 'Bienestar', { minutos: 45, sensacion: 'Neutral', nota: 'Caminé al centro, la quiero hacer al menos 2 veces a la semana' }),
    reg('2026-12-15', 'martes', 'eje', 'Ejercicio', 'Bienestar', { minutos: 45, sensacion: 'Con energía' }),
    reg('2026-12-16', 'miércoles', 'gnex', 'Gnex', 'Trabajo', { minutos: 180, sensacion: 'Cansado', nota: 'Juntas largas' }),
    reg('2026-12-17', 'jueves', 'cam', 'Caminata', 'Bienestar', { minutos: 60, sensacion: 'Cansado' }),
    reg('2026-12-17', 'jueves', 'pel', 'Películas / series', 'Descanso', { minutos: 90, sensacion: 'Contento', nota: 'El final de temporada quedó buenísimo' }),
    reg('2026-12-18', 'viernes', 'eje', 'Ejercicio', 'Bienestar', { minutos: 45, sensacion: 'Con energía' }),
    reg('2026-12-18', 'viernes', 'gnex', 'Gnex', 'Trabajo', { minutos: 120 }),
    reg('2026-12-19', 'sábado', 'cam', 'Caminata', 'Bienestar', { minutos: 30, sensacion: 'Cansado' }),
    reg('2026-12-20', 'domingo', 'cam', 'Caminata', 'Bienestar', { minutos: 120, sensacion: 'Cansado' }),
    reg('2026-12-20', 'domingo', 'pel', 'Películas / series', 'Descanso', { minutos: 60 })
  ],
  metas: [{ actividadId: 'dib', nombre: 'Dibujo', meta: 2, dias: 0 }],
  logros: ['Llevas 6 semanas seguidas cuidándote.']
}
const sugerencias: Sugerencia[] = [{ actividadId: 'dib', veces: 1, motivo: 'Retomar' }]

const buena: Secciones = {
  titular: 'Cuatro caminatas en la semana y 6 semanas seguidas registrando',
  destacado: [
    'El lunes caminaste al centro y quieres repetirlo al menos 2 veces a la semana.',
    'El jueves viste el final de temporada, que "quedó buenísimo".'
  ],
  metas: 'Dibujo no lo registramos ningún día; la meta era de 2.',
  sentir: 'Los días de ejercicio, con energía; el cansancio vino con las caminatas largas y con el trabajo.',
  proxima: 'Para la próxima, dibujo una vez, aunque sea un ratito. Veamos cómo nos va.'
}

describe('entradaParaModelo', () => {
  it('separa días por actividad de la racha y agrupa sensaciones por actividad', () => {
    const m = entradaParaModelo(semana)
    expect(m.semana).toMatchObject({ diasConRegistro: 7, semanasSeguidasRegistrando: 6 })
    const cam = m.actividadesHechas.find((a) => a.id === 'cam')!
    expect(cam).toMatchObject({ dias: 4, diasSemanaAnterior: 3, tiempo: '4 h 15 min', sensaciones: { Neutral: 1, Cansado: 3 } })
    expect(m.actividadesHechas.find((a) => a.id === 'eje')!.sensaciones).toEqual({ 'Con energía': 2 })
    expect(m.actividadesHechas[0].id).toBe('cam') // la más hecha primero
    expect(m.sinRegistro.map((a) => a.id)).toEqual(['dib', 'bajo'])
    expect(m.metas).toEqual(['Dibujo: 0 días contra la meta de 2 (sin registro)'])
    expect(m.registros).toHaveLength(10)
  })

  it('funciona con versiones viejas de la app (sin registros ni metas)', () => {
    const m = entradaParaModelo({ ...semana, registros: undefined, metas: undefined, racha: undefined })
    expect(m.actividadesHechas[0]).not.toHaveProperty('sensaciones')
    expect(m.metas).toEqual([])
    expect(m.semana).not.toHaveProperty('semanasSeguidasRegistrando')
  })
})

describe('revisarSecciones', () => {
  const revisar = (cambios: Partial<Secciones>, sug = sugerencias) => revisarSecciones({ ...buena, ...cambios }, sug, semana)

  it('una revisión correcta pasa sin problemas', () => {
    expect(revisar({})).toEqual([])
  })

  it('caza la racha usada como días de caminata', () => {
    const p = revisar({ titular: 'Caminaste 6 veces y mantuviste 6 semanas seguidas cuidándote' })
    expect(p).toHaveLength(1)
    expect(p[0]).toMatchObject({ seccion: 'titular' })
    expect(p[0].motivo).toContain('fueron 4 días')
  })

  it('caza un conteo dicho con el nombre de la actividad ("tres caminatas")', () => {
    expect(revisar({ titular: 'Cinco caminatas y mucho descanso' })[0]).toMatchObject({ seccion: 'titular' })
    expect(revisar({ titular: 'Cuatro caminatas y mucho descanso' })).toEqual([])
  })

  it('una racha equivocada también se marca', () => {
    expect(revisar({ titular: 'Llevas 8 semanas seguidas registrando' })[0]).toMatchObject({ seccion: 'titular' })
  })

  it('las metas tienen que decir sus días y su meta', () => {
    const p = revisar({ metas: 'Dibujo no se registró ningún día.' })
    expect(p).toEqual([{ seccion: 'metas', motivo: 'falta "Dibujo: 0 días contra la meta de 2 (sin registro)"' }])
  })

  it('no acepta una sensación que esa actividad no tuvo', () => {
    const p = revisar({ sentir: 'Los días de ejercicio y de trabajo sentiste cansancio.' })
    expect(p).toHaveLength(1)
    expect(p[0].motivo).toContain('Ejercicio')
    // el trabajo sí fue con cansancio, y una actividad sin registros esta semana no cuenta
    expect(revisar({ sentir: 'El cansancio vino con el trabajo; la música quedó en pausa y nada de contento ahí.' })).toEqual([])
  })

  it('el cierre tiene que hablar de la primera sugerencia', () => {
    const p = revisar({ proxima: 'Retoma "Bajo / música" una vez la próxima semana.' })
    expect(p).toEqual([{ seccion: 'proxima', motivo: 'no habla de Dibujo, la primera sugerencia' }])
  })

  it('las citas tienen que estar en las notas', () => {
    const p = revisar({ destacado: [buena.destacado[0], 'El jueves dijiste "la mejor serie del año".'] })
    expect(p).toEqual([{ seccion: 'destacado', indice: 1, motivo: 'cita algo que no está en sus notas: "la mejor serie del año"' }])
  })
})

describe('reparar', () => {
  it('reescribe solo lo que falló con datos seguros', () => {
    const mala: Secciones = {
      ...buena,
      titular: 'Caminaste 6 veces',
      destacado: ['Inventado "frase falsa".', buena.destacado[0]],
      metas: 'Dibujo no se registró ningún día.',
      proxima: 'Retoma el bajo.'
    }
    const p = revisarSecciones(mala, sugerencias, semana)
    const r = reparar({ analisis: '', sugerencias, secciones: mala }, p, semana)
    expect(r.secciones).toEqual({
      titular: 'Llevas 6 semanas seguidas cuidándote.',
      destacado: [buena.destacado[0]],
      metas: 'Dibujo no lo registramos ningún día; la meta era de 2.',
      sentir: buena.sentir,
      proxima: 'Para la próxima: Dibujo, 1 vez. Veamos cómo nos va.'
    })
    expect(r.analisis.split('\n\n')).toHaveLength(5)
    expect(revisarSecciones(r.secciones!, sugerencias, semana)).toEqual([])
  })

  it('el sentir seguro sale de las sensaciones de cada actividad', () => {
    expect(sentirSeguro(semana)).toBe('Con caminata te sentiste cansado; con ejercicio, con energía; con gnex, cansado.')
  })
})

describe('revisarConGroq: revisa y corrige', () => {
  afterEach(() => vi.unstubAllGlobals())
  const respuesta = (s: Secciones, sug = sugerencias) =>
    Response.json({ choices: [{ message: { content: JSON.stringify({ ...s, sugerencias: sug }) } }] })
  const mala: Secciones = { ...buena, titular: 'Caminaste 6 veces y mantuviste 6 semanas seguidas' }

  it('si no cuadra, le pide una corrección al mismo modelo con lo que falló', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(respuesta(mala)).mockResolvedValueOnce(respuesta(buena))
    vi.stubGlobal('fetch', fetchMock)
    const r = await revisarConGroq(semana, 'g')
    expect(r?.secciones?.titular).toBe(buena.titular)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const cuerpos = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string))
    expect(cuerpos.map((b) => b.model)).toEqual(['openai/gpt-oss-120b', 'openai/gpt-oss-120b'])
    // el modelo recibe los hechos calculados, no los conteos crudos
    expect(JSON.parse(cuerpos[0].messages[1].content)).toHaveProperty('actividadesHechas')
    const [asistente, usuario] = cuerpos[1].messages.slice(2)
    expect(asistente.role).toBe('assistant')
    expect(usuario.content).toContain('fueron 4 días')
  })

  it('si la corrección tampoco cuadra, repara la sección y no llama más', async () => {
    const fetchMock = vi.fn(async () => respuesta(mala))
    vi.stubGlobal('fetch', fetchMock)
    const r = await revisarConGroq(semana, 'g')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(r?.secciones?.titular).toBe('Llevas 6 semanas seguidas cuidándote.')
    expect(r?.secciones?.destacado).toEqual(buena.destacado)
  })

  it('sin tiempo para corregir (la app espera 60 s), repara de una vez', async () => {
    const fetchMock = vi.fn(async () => respuesta(mala))
    vi.stubGlobal('fetch', fetchMock)
    let t = 0
    const r = await revisarConGroq(semana, 'g', undefined, () => (t += 30_000))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r?.secciones?.titular).toBe('Llevas 6 semanas seguidas cuidándote.')
  })

  it('una revisión que cuadra a la primera sale con una sola llamada', async () => {
    const fetchMock = vi.fn(async () => respuesta(buena))
    vi.stubGlobal('fetch', fetchMock)
    expect((await revisarConGroq(semana, 'g'))?.secciones).toEqual(buena)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
