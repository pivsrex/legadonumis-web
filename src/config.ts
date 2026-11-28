export const CURRENT_VERSION = '1.0.49'
// URL del checkout de Legado Pro.
// null = la web no ofrece compra: los botones de Pro llevan a la descarga gratuita.
// Cuando haya pasarela aprobada, basta poner aquí la dirección del checkout para
// que todos los botones de compra vuelvan a funcionar sin tocar nada más.
export const URL_COMPRA_PRO: string | null = null
export const MAC_URL = `https://github.com/pivsrex/Legado-releases/releases/download/v${CURRENT_VERSION}/Legado-${CURRENT_VERSION}-arm64.dmg`
export const WIN_URL = `https://github.com/pivsrex/Legado-releases/releases/download/v${CURRENT_VERSION}/Legado-Setup-${CURRENT_VERSION}.exe`

// Premio del puzle: 5 % en Legado Pro. Es el único código público del sitio; los
// de comunidades y los de testers se pasan a mano y no se escriben aquí.
// Tiene que existir con este mismo nombre en la pasarela, restringido al producto
// de Legado Pro (ver docs/dia-de-lanzamiento.md en el repositorio de la app).
// No es canjeable mientras URL_COMPRA_PRO valga null.
export const DISCOUNT_CODE = 'LEGADOGAME'

// Precios de Legado Pro por moneda. DEBEN COINCIDIR con las reglas de
// Localized Pricing del producto en la pasarela: si cambias uno, cambia
// también el otro o la web prometerá una cifra y el checkout cobrará otra.
// USD es el precio base: se aplica a todo el que no caiga en EUR ni en GBP.
export const PRECIOS = { USD: 99, EUR: 99, GBP: 89 } as const
