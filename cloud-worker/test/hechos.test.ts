import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cambiosSemanaAnterior,
  candidatosDestacado,
  continuaciones,
  entradaParaModelo,
  historialDesdeRespaldo,
  lunesDeEntrada,
  reparar,
  revisarSecciones,
  sentirSeguro
} from '../src/hechos'
import worker, { type Env } from '../src/index'
import { limpiarSalida, revisarConGroq, type EntradaRevision, type Secciones, type Sugerencia } from '../src/revision'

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
    expect(p).toEqual([
      {
        seccion: 'destacado',
        indice: 1,
        texto: 'El jueves dijiste "la mejor serie del año".',
        motivo: 'cita algo que no está en sus notas: "la mejor serie del año"'
      }
    ])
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
    const r = await revisarConGroq(semana, 'g', undefined, { ahora: () => (t += 30_000) })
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

describe('destacados: lo más largo y lo que terminó o empezó', () => {
  it('pone primero lo que más vale contar, sin tomar el trabajo como lo más largo', () => {
    const c = candidatosDestacado({
      ...semana,
      registros: [
        ...semana.registros!,
        reg('2026-12-18', 'viernes', 'pel', 'Películas / series', 'Descanso', { minutos: 30, nota: 'Terminé la serie' })
      ]
    })
    expect(c.find((x) => x.actividad === 'Caminata')).toMatchObject({ dia: 'domingo', tiempo: '2 h', porque: 'lo más largo de la semana' })
    expect(c[0]).toMatchObject({ nota: 'Terminé la serie' }) // terminar algo pesa más que un rato largo sin nota
    expect(c.find((x) => x.nota === 'Terminé la serie')?.porque).toBe('terminó, empezó o retomó algo')
    expect(c.find((x) => x.actividad === 'Gnex')?.porque).toBe('un rato largo') // 3 h de trabajo: largo, pero no "lo más largo"
  })
})

describe('comparación con la semana anterior', () => {
  it('trae cada cambio ya calculado, lo que más cambió primero', () => {
    expect(cambiosSemanaAnterior(semana)).toEqual([
      'Días con algún registro: 7 días esta semana y 7 la anterior (igual)',
      'Bajo / música: 0 días esta semana y 4 la anterior (4 días menos)',
      'Ejercicio: 2 días esta semana y 0 la anterior (2 días más)',
      'Gnex: 2 días esta semana y 4 la anterior (2 días menos)',
      'Caminata: 4 días esta semana y 3 la anterior (1 día más)',
      'Películas / series: 2 días esta semana y 1 la anterior (1 día más)',
      'Dibujo: 0 días esta semana y 1 la anterior (1 día menos)'
    ])
    expect(cambiosSemanaAnterior({ ...semana, diasUsandoApp: 4 })).toEqual([]) // semana parcial: no se compara
    expect(cambiosSemanaAnterior({ ...semana, diasConRegistroAnterior: undefined })).toEqual([])
  })

  it('revisa las diferencias que escribe', () => {
    const revisar = (comparacion: string) => revisarSecciones({ ...buena, destacado: [comparacion] }, sugerencias, semana)
    expect(revisar('Caminaste 4 días, 1 más que la semana anterior.')).toEqual([])
    expect(revisar('La música bajó 4 días menos que la semana anterior; vale retomarla.')).toEqual([])
    expect(revisar('Caminaste 4 días, 2 más que la semana anterior.')[0].motivo).toBe('"2 mas que" no cuadra con la semana anterior')
    expect(revisar('Caminaste 4 días, uno menos que la semana anterior.')).toHaveLength(1) // fue uno más
    expect(revisar('El domingo caminaste una vez más con los niños.')).toEqual([]) // "una vez más" = otra vez
  })

  it('la comparación va primero y el seguimiento al final de las filas', () => {
    const r = limpiarSalida(
      JSON.stringify({ ...buena, comparacion: 'Caminaste 4 días, 1 más que la semana anterior.', seguimiento: 'Sigues con Solaris.', sugerencias }),
      semana
    )!
    expect(r.secciones!.destacado).toEqual(['Caminaste 4 días, 1 más que la semana anterior.', ...buena.destacado, 'Sigues con Solaris.'])
    // sin los campos nuevos (modelo de respaldo), queda como antes
    expect(limpiarSalida(JSON.stringify({ ...buena, sugerencias }), semana)!.secciones!.destacado).toEqual(buena.destacado)
  })
})

describe('seguimiento de lo que sigue abierto', () => {
  const conLibro: EntradaRevision = {
    ...semana,
    actividades: [...semana.actividades, { id: 'aud', nombre: 'Audiolibro', area: 'Crecimiento', veces: 1, minutos: 30, vecesAnterior: 1 }],
    registros: [...semana.registros!, reg('2026-12-17', 'jueves', 'aud', 'Audiolibro', 'Crecimiento', { minutos: 30, nota: 'Retomé Solaris de camino a casa' })]
  }
  const respaldo = {
    app: 'vital',
    datos: {
      actividades: [
        { id: 'aud', nombre: 'Audiolibro' },
        { id: 'pel', nombre: 'Películas / series' }
      ],
      registros: [
        { actividadId: 'aud', fecha: '2026-12-10', nota: 'Empecé Solaris, no le entiendo mucho' },
        { actividadId: 'aud', fecha: '2026-10-01', nota: 'Solaris hace mucho' }, // fuera de las 6 semanas
        { actividadId: 'pel', fecha: '2026-12-09', nota: 'Una película de terror' }, // sin palabra en común
        { actividadId: 'aud', fecha: '2026-12-15', nota: 'Solaris: esta misma semana' }, // ya es la semana revisada
        { actividadId: 'aud', fecha: 'mal', nota: 'x' },
        null
      ]
    }
  }

  it('toma del respaldo solo las notas de las semanas anteriores', () => {
    expect(lunesDeEntrada(conLibro)).toBe('2026-12-14')
    const h = historialDesdeRespaldo(respaldo, '2026-12-14')
    expect(h.map((x) => x.fecha)).toEqual(['2026-12-09', '2026-12-10'])
    expect(h[1]).toEqual({ fecha: '2026-12-10', actividadId: 'aud', actividad: 'Audiolibro', nota: 'Empecé Solaris, no le entiendo mucho' })
    expect(historialDesdeRespaldo({ nada: 1 }, '2026-12-14')).toEqual([])
  })

  it('une la nota de esta semana con las de antes de la misma actividad', () => {
    const c = continuaciones(conLibro, historialDesdeRespaldo(respaldo, '2026-12-14'))
    expect(c).toEqual([
      {
        actividad: 'Audiolibro',
        estaSemana: [{ dia: 'jueves', nota: 'Retomé Solaris de camino a casa' }],
        antes: [{ fecha: '2026-12-10', nota: 'Empecé Solaris, no le entiendo mucho' }]
      }
    ])
    expect(continuaciones(conLibro, [])).toEqual([])
  })

  it('lo que avanzó esta semana va antes que lo que solo se repite', () => {
    const e: EntradaRevision = {
      ...semana,
      actividades: [...semana.actividades, { id: 'lec', nombre: 'Lectura', area: 'Crecimiento', veces: 1, minutos: 30 }],
      registros: [
        reg('2026-12-15', 'martes', 'pel', 'Películas / series', 'Descanso', { nota: 'From, el final' }),
        reg('2026-12-18', 'viernes', 'lec', 'Lectura', 'Crecimiento', { nota: 'Ya casi termino Un mundo feliz' })
      ]
    }
    const h = [
      { fecha: '2026-11-03', actividadId: 'pel', actividad: 'Películas / series', nota: 'From' },
      { fecha: '2026-11-17', actividadId: 'pel', actividad: 'Películas / series', nota: 'From otra vez' },
      { fecha: '2026-12-01', actividadId: 'pel', actividad: 'Películas / series', nota: 'From' },
      { fecha: '2026-11-04', actividadId: 'lec', actividad: 'Lectura', nota: 'Capítulo 11, Un mundo feliz' },
      { fecha: '2026-12-02', actividadId: 'pel', actividad: 'Películas / series', nota: 'Otro capítulo de una serie' } // "capítulo" solo no une
    ]
    const c = continuaciones(e, h)
    expect(c.map((x) => x.actividad)).toEqual(['Lectura', 'Películas / series'])
    expect(c[1].antes.map((x) => x.fecha)).toEqual(['2026-11-03', '2026-11-17', '2026-12-01'])
  })

  it('una cita de una nota de semanas anteriores es válida', () => {
    const h = historialDesdeRespaldo(respaldo, '2026-12-14')
    const s = { ...buena, destacado: ['Sigues con Solaris, que al principio "no le entiendo mucho".'] }
    expect(revisarSecciones(s, sugerencias, conLibro, h)).toEqual([])
    expect(revisarSecciones(s, sugerencias, conLibro)).toHaveLength(1)
  })

  it('POST /revision lee el respaldo y le pasa las continuaciones al modelo', async () => {
    const guardado = new TextEncoder().encode(JSON.stringify(respaldo))
    const env = {
      API_TOKEN: 't',
      GROQ_API_KEY: 'g',
      BUCKET: { get: async (k: string) => (k === 'respaldos/ultimo.json' ? { body: new Response(guardado).body } : null) }
    } as unknown as Env
    const fetchMock = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify({ ...buena, comparacion: '', seguimiento: '', sugerencias }) } }] })
    )
    vi.stubGlobal('fetch', fetchMock)
    const res = await worker.fetch(
      new Request('https://w.dev/revision', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(conLibro) }) as never,
      env
    )
    expect(res.status).toBe(200)
    const enviado = JSON.parse(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).messages[1].content)
    expect(enviado.continuaciones[0].actividad).toBe('Audiolibro')
    expect(enviado.cambiosSemanaAnterior[1]).toContain('Bajo / música')
    expect(enviado.candidatosDestacado.map((c: { actividad: string }) => c.actividad)).toContain('Caminata')
    vi.unstubAllGlobals()
  })
})
