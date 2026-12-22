// POST /api/webhook/dodo
// Recibe eventos de Dodo Payments (Standard Webhooks) y gestiona licencias y
// créditos en D1.
//
// Eventos gestionados:
//   license_key.created  → Inicializa o completa la fila de licencia y abona créditos iniciales
//   payment.succeeded    → Guarda email/customer en la licencia, o suma créditos a un pack
//   refund.succeeded     → Marca la licencia como 'revocada'
//
// La firma sigue la especificación Standard Webhooks (HMAC-SHA256, cabeceras
// webhook-id / webhook-timestamp / webhook-signature). Ver verificarFirma().

import { CREDITOS_INICIALES, CREDITOS_PACK_200 } from '../_shared/creditos.js'
import { normalizarClave } from '../_shared/licencia.js'

export async function onRequestPost(context) {
  const rawBody = await context.request.text()

  const webhookId        = context.request.headers.get('webhook-id') ?? ''
  const webhookTimestamp = context.request.headers.get('webhook-timestamp') ?? ''
  const webhookSignature = context.request.headers.get('webhook-signature') ?? ''

  const valida = await verificarFirma(
    webhookId, webhookTimestamp, rawBody, webhookSignature,
    context.env.DODO_WEBHOOK_SECRET,
  )
  if (!valida) return new Response('Unauthorized', { status: 401 })

  const db = context.env.DB
  if (!db) return new Response('DB not configured', { status: 503 })

  let payload
  try { payload = JSON.parse(rawBody) } catch { return new Response('Bad JSON', { status: 400 }) }

  const tipo = payload.type ?? ''

  // Idempotencia: si el mismo aviso ya fue procesado, responder 200 sin hacer nada.
  // INSERT ... ON CONFLICT DO NOTHING + meta.changes evita la carrera que dejaría
  // un SELECT+INSERT.
  let rIdem
  try {
    rIdem = await db
      .prepare(`INSERT INTO webhooks_vistos (webhook_id, tipo) VALUES (?1, ?2) ON CONFLICT DO NOTHING`)
      .bind(webhookId, tipo)
      .run()
  } catch {
    return new Response('DB error', { status: 500 })
  }
  if (rIdem.meta.changes === 0) return new Response('ok')

  try {
    if (tipo === 'license_key.created') return await manejarLicenciaCreada(payload.data, db, webhookId, context.env)
    if (tipo === 'payment.succeeded')   return await manejarPagoExitoso(payload.data, db, context.env.DODO_PRODUCT_CREDITOS_200, webhookId, context.env)
    if (tipo === 'refund.succeeded')    return await manejarReembolso(payload.data, db)

    console.warn('[dodo-webhook] tipo no gestionado:', tipo)
    return new Response('ok')
  } catch (err) {
    // El aviso se apuntó en `webhooks_vistos` ANTES de procesarlo, para que dos
    // entregas simultáneas del mismo no hagan el trabajo dos veces. Si el
    // proceso falla hay que soltar esa marca: de lo contrario el reintento de
    // Dodo la encuentra, responde 'ok' sin hacer nada, y el aviso se pierde
    // para siempre mientras el panel asegura que se entregó bien. Pasó el 28 de
    // noviembre de 2026 con una licencia que quedó sin clave ni créditos.
    console.error(`[dodo-webhook] fallo procesando ${tipo} (${webhookId}):`, err)
    try {
      await db.prepare(`DELETE FROM webhooks_vistos WHERE webhook_id = ?1`).bind(webhookId).run()
    } catch (err2) {
      console.error('[dodo-webhook] no se pudo soltar la marca de idempotencia:', err2)
    }
    return new Response('DB error', { status: 500 })
  }
}

// ── Gestores de eventos ───────────────────────────────────────────────────────

async function manejarLicenciaCreada(data, db, webhookId, env) {
  const clave      = normalizarClave(data?.key)
  const paymentId  = data?.payment_id  ?? null
  const customerId = data?.customer_id ?? null
  const dodoLicId  = data?.id          ?? null

  if (!clave) return new Response('ok')

  // Completa la fila que `payment.succeeded` haya dejado a medias, buscándola por
  // el identificador del pago. Devuelve cuántas filas tocó.
  const completarPendiente = async () => {
    const r = await db
      .prepare(
        `UPDATE licencias
            SET license_key = ?1, customer_id = ?2, dodo_lic_id = ?3, estado = 'activa'
          WHERE payment_id = ?4 AND license_key IS NULL`,
      )
      .bind(clave, customerId, dodoLicId, paymentId)
      .run()
    return r.meta.changes
  }

  // Paso 1: completar fila pendiente si payment.succeeded llegó antes.
  const tocadas = await completarPendiente()

  // Paso 2: si no había fila pendiente, insertar o completar por license_key.
  if (tocadas === 0) {
    try {
      await db
        .prepare(
          `INSERT INTO licencias (license_key, creditos, iniciales_otorgados, estado, customer_id, payment_id, dodo_lic_id)
           VALUES (?1, 0, 0, 'activa', ?2, ?3, ?4)
           ON CONFLICT (license_key) DO UPDATE SET
             customer_id = COALESCE(excluded.customer_id, licencias.customer_id),
             payment_id  = COALESCE(excluded.payment_id,  licencias.payment_id),
             dodo_lic_id = COALESCE(excluded.dodo_lic_id, licencias.dodo_lic_id)`,
        )
        .bind(clave, customerId, paymentId, dodoLicId)
        .run()
    } catch (err) {
      // Carrera con `payment.succeeded`: los dos avisos de una misma compra
      // llegan en el mismo segundo. Si el del pago creó su fila entre el paso 1
      // y este INSERT, el índice único de `payment_id` rechaza la inserción —y
      // el ON CONFLICT de arriba no la cubre, porque mira `license_key`—. En ese
      // caso la fila ya está, así que basta completarla.
      if (await completarPendiente() === 0) throw err
      console.warn('[dodo-webhook] carrera con payment.succeeded resuelta al completar la fila')
    }
  }

  // Paso 3: abonar créditos iniciales (guarda atómica; idempotente).
  await db
    .prepare(
      `UPDATE licencias
          SET creditos = creditos + ?2, iniciales_otorgados = 1
        WHERE license_key = ?1 AND iniciales_otorgados = 0`,
    )
    .bind(clave, CREDITOS_INICIALES)
    .run()

  // Paso 4: enviar correo de bienvenida si la fila ya está completa.
  await intentarCorreoBienvenida(db, paymentId, webhookId, env)

  console.log(`[dodo-webhook] license_key.created procesado — …${clave.slice(-4)}`)
  return new Response('ok')
}

// Ejecuta una consulta SELECT con LIMIT 2 y devuelve la license_key solo si
// hay exactamente una coincidencia. Con cero filas devuelve null; con dos o más,
// señala ambigüedad para que el llamador lo anote en los diagnósticos.
async function buscarClavePorCriterio(db, sql, valorBusqueda) {
  const { results } = await db.prepare(sql).bind(valorBusqueda).all()
  if (results.length === 1) return { clave: results[0].license_key, ambiguo: false }
  if (results.length > 1)  return { clave: null, ambiguo: true }
  return { clave: null, ambiguo: false }
}

// El idioma se deduce del país de facturación porque Dodo no sabe en qué idioma
// usa la aplicación el comprador. Es una aproximación; un alemán que compre desde
// Londres recibirá el correo en inglés.

export function idiomaPorPais(pais) {
  const p = (pais ?? '').trim().toUpperCase()
  if (['ES','MX','AR','CO','CL','PE','VE','EC','GT','CU','BO','DO','HN','PY','SV','NI','CR','PA','UY','PR'].includes(p)) return 'es'
  if (['FR','BE','LU','MC'].includes(p)) return 'fr'
  if (['DE','AT','CH','LI'].includes(p)) return 'de'
  return 'en'
}

// Envía un correo transaccional de Loops sin romper el flujo si falla.
// txIds: { es, en, fr, de } con los identificadores de plantilla por idioma.
// dataVariables: objeto con variables de datos para la plantilla (opcional).
// nombreCorreo: etiqueta para los mensajes de registro (p. ej. 'bienvenida', 'créditos').
async function enviarCorreo(email, pais, idWebhook, env, txIds, dataVariables, nombreCorreo) {
  if (!email) {
    console.warn(`[dodo-webhook] correo de ${nombreCorreo} sin enviar: email del comprador no disponible`)
    return false
  }
  const idioma = idiomaPorPais(pais)
  const transactionalId = txIds[idioma]
  if (!transactionalId || !env.LOOPS_API_KEY) {
    console.warn(`[dodo-webhook] correo de ${nombreCorreo} sin enviar: falta configuración de Loops (idioma: ${idioma})`)
    return false
  }
  const payload = { transactionalId, email }
  if (dataVariables) payload.dataVariables = dataVariables
  try {
    const res = await fetch('https://app.loops.so/api/v1/transactional', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + env.LOOPS_API_KEY,
        'Idempotency-Key': idWebhook,
      },
      body: JSON.stringify(payload),
    })
    if (res.ok) {
      console.log(`[dodo-webhook] correo de ${nombreCorreo} enviado — idioma: ${idioma}, país: ${pais ?? 'desconocido'}`)
      return true
    } else {
      const json = await res.json().catch(() => ({}))
      console.error(`[dodo-webhook] error Loops al enviar correo de ${nombreCorreo} — status: ${res.status}, mensaje: ${json.message ?? '(sin mensaje)'}`)
      return false
    }
  } catch (err) {
    console.error(`[dodo-webhook] excepción al enviar correo de ${nombreCorreo}:`, err?.message ?? err)
    return false
  }
}

// clave: license_key del comprador, viaja como variable de datos para la plantilla.
async function enviarCorreoCompra(email, pais, idWebhook, env, clave) {
  return enviarCorreo(email, pais, idWebhook, env, {
    es: env.LOOPS_TX_COMPRA_ES,
    en: env.LOOPS_TX_COMPRA_EN,
    fr: env.LOOPS_TX_COMPRA_FR,
    de: env.LOOPS_TX_COMPRA_DE,
  }, { clave }, 'bienvenida')
}

// abonados: créditos sumados en esta compra.
// creditos: saldo total de la licencia tras el abono.
async function enviarCorreoCreditos(email, pais, idWebhook, env, abonados, creditos) {
  return enviarCorreo(email, pais, idWebhook, env, {
    es: env.LOOPS_TX_CREDITOS_ES,
    en: env.LOOPS_TX_CREDITOS_EN,
    fr: env.LOOPS_TX_CREDITOS_FR,
    de: env.LOOPS_TX_CREDITOS_DE,
  }, { abonados, creditos }, 'créditos')
}

// Envía el correo de bienvenida exactamente una vez, cuando la fila ya tiene
// tanto license_key como email. La guarda atómica sobre bienvenida_enviada
// impide el doble envío cuando los dos avisos de una misma venta llegan en
// paralelo o muy seguidos.
async function intentarCorreoBienvenida(db, paymentId, webhookId, env) {
  if (!paymentId) return

  const r = await db
    .prepare(
      `UPDATE licencias SET bienvenida_enviada = 1
        WHERE payment_id = ?1 AND bienvenida_enviada = 0
          AND license_key IS NOT NULL AND email IS NOT NULL`,
    )
    .bind(paymentId)
    .run()

  if (r.meta.changes === 0) return  // fila incompleta o correo ya enviado

  const fila = await db
    .prepare(`SELECT license_key, email, pais FROM licencias WHERE payment_id = ?1`)
    .bind(paymentId)
    .first()

  if (!fila) return

  const ok = await enviarCorreoCompra(fila.email, fila.pais, webhookId, env, fila.license_key)

  if (!ok) {
    console.error(`[dodo-webhook] correo de bienvenida fallido — payment_id: ${paymentId}, bienvenida_enviada revertida a 0`)
    try {
      await db
        .prepare(`UPDATE licencias SET bienvenida_enviada = 0 WHERE payment_id = ?1`)
        .bind(paymentId)
        .run()
    } catch (err) {
      console.error('[dodo-webhook] no se pudo revertir bienvenida_enviada:', err)
    }
  }
}

async function manejarPagoExitoso(data, db, productoCreditosId, webhookId, env) {
  const paymentId   = data?.payment_id      ?? null
  const email       = data?.customer?.email ?? null
  const customerId  = data?.customer?.customer_id ?? null   // NO es `.id`: el aviso lo manda así
  const metadata    = data?.metadata        ?? {}
  const productCart = data?.product_cart    ?? []

  // Comprobar si es compra de pack de créditos.
  const itemCreditos = productoCreditosId
    ? productCart.find(item => item.product_id === productoCreditosId)
    : null

  if (itemCreditos) {
    const cantidad = itemCreditos.quantity ?? 1

    // Buscar la licencia a recargar. Orden de preferencia:
    //   1) metadata.license_key — Dodo no transporta esta metadata cuando el checkout
    //      se abre por enlace de pago (verificado: el evento llega con metadata: {}).
    //      Se conserva como primera vía porque al crear sesiones de checkout por API
    //      la metadata sí viaja con el evento.
    //   2) customer_id — identifica al cliente de forma exacta si ya compró con la
    //      misma cuenta de Dodo. Solo se acepta si hay una única coincidencia (LIMIT 2).
    //   3) email — último recurso; solo se acepta si hay una única coincidencia (LIMIT 2).
    //      Con varias coincidencias el criterio se descarta para no abonar a la licencia
    //      equivocada en silencio.

    let clave = normalizarClave(metadata.license_key)
    let criterioBusqueda = clave ? 'metadata' : null
    const diagCriterios = {}

    if (!clave) diagCriterios.metadata = 'sin_valor'

    if (!clave && customerId) {
      const r = await buscarClavePorCriterio(
        db,
        `SELECT license_key FROM licencias WHERE customer_id = ?1 AND license_key IS NOT NULL LIMIT 2`,
        customerId,
      )
      if (r.ambiguo)    diagCriterios.customer_id = 'ambiguo'
      else if (r.clave) { clave = r.clave; criterioBusqueda = 'customer_id' }
      else              diagCriterios.customer_id = 'no_encontrado'
    } else if (!customerId) {
      diagCriterios.customer_id = 'sin_valor'
    }

    if (!clave && email) {
      const r = await buscarClavePorCriterio(
        db,
        `SELECT license_key FROM licencias WHERE email = ?1 AND license_key IS NOT NULL LIMIT 2`,
        email,
      )
      if (r.ambiguo)    diagCriterios.email = 'ambiguo'
      else if (r.clave) { clave = r.clave; criterioBusqueda = 'email' }
      else              diagCriterios.email = 'no_encontrado'
    } else if (!email) {
      diagCriterios.email = 'sin_valor'
    }

    if (!clave) {
      console.warn(`[dodo-webhook] pack sin licencia identificable — payment_id: ${paymentId}, customer_id: ${customerId}, email: ${email}`, diagCriterios)
      await db
        .prepare(
          `INSERT INTO compras_sin_procesar (license_key, variant_id, evento, payload)
           VALUES (NULL, NULL, ?1, ?2)`,
        )
        .bind('payment.succeeded', JSON.stringify({ payment_id: paymentId, customer_id: customerId, email, criterios: diagCriterios }))
        .run()
      return new Response('ok')
    }

    // Un pago que no acaba en créditos tiene que dejar rastro para poder
    // repararlo a mano, porque el cliente sí ha pagado.
    const rAbono = await db
      .prepare(
        `UPDATE licencias
            SET creditos = creditos + ?1, actualizada_en = strftime('%s','now')
          WHERE license_key = ?2`,
      )
      .bind(CREDITOS_PACK_200 * cantidad, clave)
      .run()

    if (rAbono.meta.changes === 0) {
      console.warn(`[dodo-webhook] pack para licencia inexistente — payment_id: ${paymentId}, customer_id: ${customerId}, email: ${email}, clave: …${clave.slice(-4)}`)
      await db
        .prepare(
          `INSERT INTO compras_sin_procesar (license_key, variant_id, evento, payload)
           VALUES (?1, NULL, ?2, ?3)`,
        )
        .bind(clave, 'payment.succeeded', JSON.stringify({ payment_id: paymentId, customer_id: customerId, email, creditos: CREDITOS_PACK_200 * cantidad }))
        .run()
      return new Response('ok')
    }

    console.log(`[dodo-webhook] pack ${cantidad}×200 abonado — …${clave.slice(-4)} (criterio: ${criterioBusqueda})`)

    // Este correo existe porque el único mensaje que recibía el comprador de créditos
    // lo firmaba la pasarela y no Legado. Recuerda al comprador que debe cerrar y
    // volver a abrir la aplicación — es la duda más probable: el saldo no cambia
    // en pantalla hasta reiniciar.
    const rSaldo = await db
      .prepare(`SELECT creditos FROM licencias WHERE license_key = ?1`)
      .bind(clave)
      .first()
    await enviarCorreoCreditos(
      email,
      data?.billing?.country ?? null,
      webhookId,
      env,
      CREDITOS_PACK_200 * cantidad,
      rSaldo?.creditos ?? null,
    )

    return new Response('ok')
  }

  // Compra de licencia: guardar email, customer_id y pais por payment_id.
  // Si la fila ya existe (license_key.created llegó antes), añadir el email.
  // Si no existe, crear placeholder con license_key = NULL para que
  // license_key.created la complete cuando llegue.
  const pais = data?.billing?.country ?? null

  const rExistente = await db
    .prepare(
      // COALESCE: si este aviso llega sin uno de los datos, no borra el que
      // ya hubiera guardado `license_key.created`.
      `UPDATE licencias
          SET email       = COALESCE(?1, email),
              customer_id = COALESCE(?2, customer_id),
              pais        = COALESCE(?3, pais)
        WHERE payment_id = ?4`,
    )
    .bind(email, customerId, pais, paymentId)
    .run()

  if (rExistente.meta.changes === 0) {
    await db
      .prepare(
        `INSERT INTO licencias (license_key, creditos, iniciales_otorgados, estado, email, customer_id, payment_id, pais)
         VALUES (NULL, 0, 0, 'activa', ?1, ?2, ?3, ?4)`,
      )
      .bind(email, customerId, paymentId, pais)
      .run()
  }

  await intentarCorreoBienvenida(db, paymentId, webhookId, env)
  return new Response('ok')
}

async function manejarReembolso(data, db) {
  const paymentId = data?.payment_id ?? null
  if (!paymentId) return new Response('ok')

  await db
    .prepare(`UPDATE licencias SET estado = 'revocada' WHERE payment_id = ?1`)
    .bind(paymentId)
    .run()

  return new Response('ok')
}

// ── Verificación de firma Standard Webhooks ───────────────────────────────────

async function verificarFirma(webhookId, webhookTimestamp, rawBody, signatureHeader, secretEnv) {
  if (!secretEnv || !signatureHeader || !webhookId || !webhookTimestamp) return false

  // Rechazar si el timestamp se aleja más de 5 minutos en cualquier dirección.
  const ahora = Math.floor(Date.now() / 1000)
  const ts = parseInt(webhookTimestamp, 10)
  if (isNaN(ts) || Math.abs(ahora - ts) > 300) return false

  // Decodificar secreto: quitar prefijo whsec_ y base64-decodificar.
  let secretBytes
  try {
    const secretStr = secretEnv.startsWith('whsec_') ? secretEnv.slice(6) : secretEnv
    secretBytes = Uint8Array.from(atob(secretStr), c => c.charCodeAt(0))
  } catch {
    return false
  }

  let clave
  try {
    clave = await crypto.subtle.importKey(
      'raw', secretBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false, ['sign'],
    )
  } catch {
    return false
  }

  const enc = new TextEncoder()
  const contenido = `${webhookId}.${webhookTimestamp}.${rawBody}`
  const sigBytes = await crypto.subtle.sign('HMAC', clave, enc.encode(contenido))
  const firmaEsperada = btoa(String.fromCharCode(...new Uint8Array(sigBytes)))

  // La cabecera puede traer varias firmas separadas por espacio: v1,<b64> v1,<b64>
  for (const parte of signatureHeader.split(' ')) {
    const sep = parte.indexOf(',')
    if (sep === -1) continue
    const prefijo = parte.slice(0, sep)
    const firma   = parte.slice(sep + 1)
    if (prefijo === 'v1' && tiempoConstanteIgual(firmaEsperada, firma)) return true
  }
  return false
}

function tiempoConstanteIgual(a, b) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
