import { useRef, useEffect } from 'react'
import { br, RevealWrapper } from '../utils/text'
import type { Content } from '../content/types'

interface Props { content: Content }

function LazyVideo({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // En móvil no hay vídeos ni posters (los paneles van ocultos por CSS):
    // el visitante móvil no paga ninguna descarga de esta sección
    if (!window.matchMedia('(min-width: 769px)').matches) return
    el.poster = poster
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) el.play().catch(() => {})
        else el.pause()
      },
      { threshold: 0.1 }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [src])

  const poster = src.replace(/\.mp4$/, '_poster.webp')

  return (
    <video
      ref={ref} muted loop playsInline preload="none"
      style={{ width: '100%', display: 'block', aspectRatio: '16 / 9', objectFit: 'cover', background: '#181818' }}
    >
      <source src={src} type="video/mp4" />
    </video>
  )
}

function CoinLogo() {
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const obs = new IntersectionObserver(
      ([entry]) => {
        // Destello al entrar en pantalla; se resetea al salir para repetir en el siguiente scroll
        if (entry.isIntersecting) el.classList.add('is-shining')
        else el.classList.remove('is-shining')
      },
      { threshold: 0.9 }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  return (
    <span
      ref={ref}
      className="lg-coin-shine"
      style={{ position: 'relative', display: 'block', width: 24, height: 24 }}
    >
      <img
        src="/assets/LogoOscSolo96.webp"
        alt=""
        width={24}
        height={24}
        style={{ display: 'block', width: '100%', height: '100%' }}
      />
    </span>
  )
}

const TOP     = 80
const CARD_H  = 580
const OVERLAP = CARD_H

export default function Showcase({ content: C }: Props) {
  const CARDS = [
    { title: C.sc1_titulo,       desc: C.sc1_desc,       src: C.asset_sc1,      reverse: false },
    { title: C.sc2_titulo,       desc: C.sc2_desc,       src: C.asset_sc2,      reverse: true  },
    { title: C.sc_anota_titulo,  desc: C.sc_anota_desc,  src: C.asset_sc_anota, reverse: false },
    { title: C.sc4_titulo,       desc: C.sc4_desc,       src: C.asset_sc4,      reverse: true  },
    { title: C.sc_stats_titulo,  desc: C.sc_stats_desc,  src: C.asset_sc_stats, reverse: false },
    { title: C.sc3_titulo,       desc: C.sc3_desc,       src: C.asset_sc3,      reverse: true  },
    { title: C.sc5_titulo,          desc: C.sc5_desc,          src: C.asset_sc5,         reverse: false },
    { title: C.sc_consultas_titulo, desc: C.sc_consultas_desc, src: C.asset_sc_consultas, reverse: true  },
    { title: C.sc_biblioteca_titulo, desc: C.sc_biblioteca_desc, src: C.asset_sc_biblioteca, reverse: false },
    // La décima tarjeta solo aparece cuando su vídeo existe: con la ruta vacía no
    // se dibuja, así la web se puede publicar sin esperar a tener el vídeo.
    ...(C.asset_sc_movil
      ? [{ title: C.sc_movil_titulo, desc: C.sc_movil_desc, src: C.asset_sc_movil, reverse: true }]
      : []),
  ]

  const N = CARDS.length

  const TextPanel = ({ card, i }: { card: typeof CARDS[0], i: number }) => (
    <div style={{
      background: '#181818', padding: '48px 32px',
      display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 20,
    }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <CoinLogo />
        <span style={{ font: '500 12px/1 var(--font-body)', letterSpacing: '0.1em', color: 'var(--ds-text-mid)' }}>
          <span style={{ color: 'var(--ds-accent)' }}>{String(i + 1).padStart(2, '0')}</span>
          {' / '}
          {String(N).padStart(2, '0')}
        </span>
      </div>
      <h3 style={{ font: '600 clamp(20px, 1.8vw, 26px)/1.25 var(--font-display)', letterSpacing: '-0.02em', color: 'var(--ds-text-high)', margin: 0 }}>
        {br(card.title)}
      </h3>
      <p style={{ font: '400 16px/1.75 var(--font-body)', color: 'var(--ds-text-mid)', margin: 0 }}>
        {card.desc}
      </p>
    </div>
  )

  const MediaPanel = ({ src }: { src: string }) => (
    <div className="lg-showcase-media" style={{
      position: 'relative', overflow: 'hidden', background: '#181818',
      padding: '20px', display: 'flex', alignItems: 'stretch',
    }}>
      <div style={{ flex: 1, borderRadius: 10, overflow: 'hidden' }}>
        <LazyVideo src={src} />
      </div>
    </div>
  )

  return (
    <section id="showcase" style={{ background: 'var(--ds-bg-0)' }}>
      <style>{`
        /* Destello de luz sobre el logo, como un reflejo en el metal */
        .lg-coin-shine::after {
          content: '';
          position: absolute; inset: 0;
          -webkit-mask-image: url('/assets/LogoOscSolo96.webp');
          mask-image: url('/assets/LogoOscSolo96.webp');
          -webkit-mask-size: 100% 100%;
          mask-size: 100% 100%;
          background: linear-gradient(115deg, transparent 32%, rgba(255,248,222,0.95) 50%, transparent 68%) no-repeat;
          background-size: 260% 100%;
          background-position: 170% 0;
          pointer-events: none;
        }
        .lg-coin-shine.is-shining::after {
          animation: lgShineSweep 1.1s ease 250ms forwards;
        }
        @keyframes lgShineSweep { to { background-position: -70% 0; } }
        @media (prefers-reduced-motion: reduce) {
          .lg-coin-shine.is-shining::after { animation: none; }
        }
      `}</style>
      <div className="lg-showcase-header" style={{ maxWidth: 1200, margin: '0 auto', padding: '125px 32px 48px' }}>
        <RevealWrapper>
          <h2 style={{ font: '600 clamp(28px, 3.5vw, 48px)/1.12 var(--font-display)', letterSpacing: '-0.025em', color: 'var(--ds-heading)', margin: '0 auto', textAlign: 'center', maxWidth: 760 }}>
            {br(C.sc_h2)}
          </h2>
        </RevealWrapper>
      </div>

      {CARDS.map((card, i) => (
        <div key={i} className="lg-showcase-section" style={{
          position: 'relative',
          minHeight: i < N - 1 ? '160vh' : '100vh',
          marginTop: i > 0 ? -OVERLAP : 0,
        }}>
          <div className="lg-showcase-sticky" style={{
            position: 'sticky', top: TOP, zIndex: i + 1,
            padding: '0 32px', boxSizing: 'border-box',
          }}>
            <div className="lg-showcase-card" style={{
              maxWidth: 1200, margin: '0 auto', height: CARD_H,
              borderRadius: 18, overflow: 'hidden',
              display: 'grid',
              gridTemplateColumns: card.reverse ? '320px 1fr' : '1fr 320px',
              background: '#181818', border: '1px solid rgba(255,255,255,0.06)',
              boxShadow: '0 12px 40px rgba(0,0,0,0.45)',
            }}>
              {card.reverse ? (
                <><TextPanel card={card} i={i} /><MediaPanel src={card.src} /></>
              ) : (
                <><MediaPanel src={card.src} /><TextPanel card={card} i={i} /></>
              )}
            </div>
          </div>
        </div>
      ))}

      <div style={{ height: 0 }} />
    </section>
  )
}
