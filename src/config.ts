export const CURRENT_VERSION = '1.1.2'
// ── Interruptor de la tienda ─────────────────────────────────────────────────
// true  = la compra está abierta: se muestra el botón de compra de Pro.
// false = tienda cerrada: los botones de Pro llevan a la descarga gratuita
//         y se muestra la etiqueta de «próximamente».
export const COMPRA_ABIERTA = true

// Rutas de compra por idioma. Son redirecciones propias que saltan al checkout
// de la pasarela: el último segmento decide a qué página de gracias vuelve el
// comprador según el idioma, por eso no se escribe aquí la URL de la pasarela.
export function urlCompraPro(): string {
  if (typeof location === 'undefined') return '/comprar'
  if (location.pathname.startsWith('/en/')) return '/comprar/en'
  if (location.pathname.startsWith('/fr/')) return '/comprar/fr'
  if (location.pathname.startsWith('/de/')) return '/comprar/de'
  return '/comprar/es'
}
export const MAC_URL = `https://github.com/pivsrex/Legado-releases/releases/download/v${CURRENT_VERSION}/Legado-${CURRENT_VERSION}-arm64.dmg`
export const WIN_URL = `https://github.com/pivsrex/Legado-releases/releases/download/v${CURRENT_VERSION}/Legado-Setup-${CURRENT_VERSION}.exe`

// Premio del puzle: 5 % en Legado Pro. Es el único código público del sitio; los
// de comunidades y los de testers se pasan a mano y no se escriben aquí.
// Tiene que existir con este mismo nombre en la pasarela, restringido al producto
// de Legado Pro (ver docs/dia-de-lanzamiento.md en el repositorio de la app).
// No es canjeable mientras COMPRA_ABIERTA valga false.
export const DISCOUNT_CODE = 'LEGADOGAME'

// Precios de Legado Pro por moneda. DEBEN COINCIDIR con las reglas de
// Localized Pricing del producto en la pasarela: si cambias uno, cambia
// también el otro o la web prometerá una cifra y el checkout cobrará otra.
// USD es el precio base: se aplica a todo el que no caiga en EUR, GBP ni CHF.
export const PRECIOS = { USD: 99, EUR: 99, GBP: 89, CHF: 89 } as const
