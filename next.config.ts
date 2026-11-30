import createNextIntlPlugin from 'next-intl/plugin'

import type { NextConfig } from 'next'

/**
 * MIGRATION Next 14 → 16 : ce fichier était next.config.mjs avec un typage
 * JSDoc, parce que Next 14 ne lisait pas les configs TypeScript. Next 15+ les
 * supporte nativement, d'où le retour au .ts et au typage réel via NextConfig.
 * Bénéfice supplémentaire : `npm run typecheck` valide désormais cette config.
 */

const isDev = process.env.NODE_ENV === 'development'

/**
 * Hôte Supabase déduit de NEXT_PUBLIC_SUPABASE_URL.
 * Next charge les fichiers .env avant d'évaluer cette config, donc la variable
 * est disponible ici. On préfère l'hôte exact au joker : CSP et remotePatterns
 * restent aussi restrictifs que possible.
 */
function getSupabaseHost(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!url) return null
  try {
    return new URL(url).hostname
  } catch {
    console.warn('[next.config] NEXT_PUBLIC_SUPABASE_URL est invalide — repli sur *.supabase.co')
    return null
  }
}

const supabaseHost = getSupabaseHost()

/** Hôte exact si connu, sinon joker (skill 14) pour ne pas casser les images. */
const supabaseImgSrc = supabaseHost ? `https://${supabaseHost}` : 'https://*.supabase.co'
const supabaseConnectSrc = supabaseHost
  ? `https://${supabaseHost} wss://${supabaseHost}`
  : 'https://*.supabase.co wss://*.supabase.co'

/**
 * Content-Security-Policy — skill 14, resserrée sur deux points :
 * - 'unsafe-eval' uniquement en dev (rechargement à chaud). Le build n'en a pas besoin.
 * - pas de fonts.googleapis.com / fonts.gstatic.com : next/font/google (skill 12)
 *   télécharge les polices au build et les sert depuis notre propre origine.
 */
/**
 * Domaines Crisp — widget de chat.
 *
 * Ajoutés inconditionnellement : la CSP est construite au build, alors que
 * l'activation du widget dépend d'une variable d'exécution. Les autoriser en
 * permanence évite qu'activer la clé sur Vercel ne produise un widget
 * silencieusement bloqué par la CSP, symptôme difficile à relier à sa cause.
 *
 * Répartition par directive :
 *   l.js et son runtime          → script-src
 *   API et WebSocket temps réel  → connect-src
 *   avatars et pièces jointes    → img-src
 *   styles et polices de l'iframe → style-src / font-src
 */
const CRISP_SCRIPT = 'https://client.crisp.chat'
const CRISP_CONNECT = 'https://client.crisp.chat wss://client.relay.crisp.chat'
const CRISP_IMG = 'https://client.crisp.chat https://image.crisp.chat https://storage.crisp.chat'

/**
 * ⚠️ `script-src 'unsafe-inline'` — LIMITE CONNUE, NON CORRIGÉE, ASSUMÉE.
 *
 * Relevé par l'audit de sécurité du 2026-07-30 : `'unsafe-inline'` retire à la
 * CSP l'essentiel de sa valeur contre le XSS. En cas d'injection HTML, un
 * `<script>` en ligne s'exécuterait.
 *
 * POURQUOI ON LE GARDE MALGRÉ TOUT. Next injecte ses propres scripts en ligne
 * (amorçage, données de flux RSC). La seule alternative propre est un nonce
 * par requête, ce qui suppose de fabriquer la CSP dans le proxy — donc de
 * rendre DYNAMIQUE chaque page qui la reçoit. Or ce site est très largement
 * pré-rendu (voir la sortie de `npm run build` : presque tout est en ● SSG,
 * avec ISR à 1 h). Échanger cela contre un durcissement dont on n'a
 * aujourd'hui aucun usage — l'audit n'a trouvé AUCUN point d'injection —
 * serait un mauvais marché, et une décision qui revient à Christian.
 *
 * CE SUR QUOI REPOSE RÉELLEMENT LA PROTECTION XSS, vérifié pendant l'audit :
 *   · aucun `dangerouslySetInnerHTML`, `innerHTML`, `eval` ni `new Function`
 *     dans tout `src/` — zéro occurrence ;
 *   · l'échappement automatique de React sur toute valeur rendue ;
 *   · aucune requête SQL textuelle : tout passe par le constructeur de
 *     requêtes PostgREST, paramétré.
 *
 * À rouvrir si l'on introduit un jour du HTML riche saisi en administration.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' ${CRISP_SCRIPT}${isDev ? " 'unsafe-eval'" : ''}`,
  `style-src 'self' 'unsafe-inline' ${CRISP_SCRIPT}`,
  `font-src 'self' data: ${CRISP_SCRIPT}`,
  // ⚠️ TEMPORAIRE — images.unsplash.com sert les photos de développement.
  // À RETIRER quand les vraies photos KO-LAB seront dans Supabase Storage
  // (voir skill 22, section « Images temporaires à remplacer »).
  //
  // i.ytimg.com — miniatures des vidéos gérées depuis /admin/videos
  // (migration 0016). Christian colle un lien, la vignette se déduit de
  // l'identifiant (lib/utils/youtube.ts) plutôt que d'exiger un
  // téléversement. Des IMAGES uniquement : `frame-src` reste absent de
  // cette CSP, donc aucune iframe YouTube, aucun script tiers et aucun
  // cookie de suivi — la lecture se fait chez l'hébergeur, dans un
  // nouvel onglet (voir BandeauVideos.tsx).
  `img-src 'self' data: blob: ${supabaseImgSrc} https://images.unsplash.com https://i.ytimg.com ${CRISP_IMG}`,
  `connect-src 'self' ${supabaseConnectSrc} ${CRISP_CONNECT}${isDev ? ' ws://localhost:* http://localhost:*' : ''}`,
  // Lecture des vidéos EN SURIMPRESSION, sans quitter le site — demandé par
  // Christian, exemple bambulab.com à l'appui.
  //
  // ⚠️ `youtube-nocookie.com` et NON `youtube.com` : le domaine sans cookie
  // ne dépose rien tant que la vidéo n'est pas lancée. Et l'iframe n'est
  // créée QU'AU CLIC (motif « facade », voir BandeauVideos.tsx) — au
  // chargement de la page il n'y a ni iframe, ni script YouTube, ni requête
  // vers Google. Le coût de cette ouverture est donc payé par la personne
  // qui décide de regarder une vidéo, pas par chaque visiteur.
  //
  // `script-src` reste fermé à YouTube : l'iframe charge ses propres scripts
  // dans SON contexte, pas dans le nôtre.
  "frame-src https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(isDev ? [] : ['upgrade-insecure-requests']),
].join('; ')

/** Headers appliqués à toutes les routes — skill 14. */
const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=31536000; includeSubDomains; preload',
  },
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
]

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Retire X-Powered-By: Next.js — moins d'empreinte pour un attaquant (skill 15).
  poweredByHeader: false,

  /**
   * ⚠️⚠️ CORRECTIF 27 août 2026, DEUXIÈME COUCHE — ce réglage ne protège PAS
   * contre un 413 sur Vercel, quelle que soit sa valeur.
   *
   * Premier correctif (même jour, plus tôt) : le défaut de Next (1 Mo)
   * coupait tout téléversement au-dessus de cette taille avant même que le
   * code applicatif ne s'exécute — porté à `7mb` pour laisser de la marge
   * aux 5 Mo annoncés partout. Ce correctif était INCOMPLET : testé
   * seulement en local (`next start`), jamais sur le vrai déploiement.
   *
   * Repéré en production le jour même : Moussa a vu la page d'erreur
   * (attrapée cette fois par error.tsx, voir sa propre note) sur un envoi
   * de 4,48 Mo — sous les 5 Mo annoncés ET sous ce plafond de 7 Mo. Cause
   * réelle : Vercel plafonne le corps de TOUTE Function serverless à
   * 4,5 Mo, EN AMONT du code Next — une limite d'infrastructure, pas une
   * option. `bodySizeLimit` ne peut pas la relever ; au-delà, Vercel renvoie
   * lui-même une 413 (FUNCTION_PAYLOAD_TOO_LARGE) avant que ce fichier de
   * config ne soit même consulté. Confirmé : recherche externe, doc Vercel.
   * `next start` ne reproduit jamais ce plafond — d'où le bug invisible en
   * local, seulement 27 minutes après le premier correctif.
   *
   * `4.5mb` ICI, PAS un chiffre plus généreux : aligner ce plafond LOCAL sur
   * le vrai plafond de production, pour que `next start`/`next dev`
   * reproduisent enfin la même limite que Vercel — plus jamais un test qui
   * passe en local et casse en prod pour cette raison précise. Les tailles
   * RÉELLEMENT acceptées restent décidées par le code applicatif, plus bas
   * que ça (4 Mo par fichier, voir TAILLE_MAX et équivalents) : la marge
   * entre 4 Mo (annoncé) et 4,5 Mo (ce plafond) couvre l'encodage multipart
   * et les autres champs du formulaire, jamais le fichier seul.
   *
   * ⚠️ Reste sous `experimental` dans Next 16.2.11 malgré la stabilité des
   * Server Actions elles-mêmes — un essai en clé top-level a échoué au
   * démarrage (« Unrecognized key(s) in object: 'serverActions' »),
   * confirmé par `node_modules/next/dist/server/config-shared.d.ts` :
   * `bodySizeLimit` est typé sous `ExperimentalConfig`, pas `NextConfig`.
   */
  experimental: {
    serverActions: {
      bodySizeLimit: '4.5mb',
    },
  },

  images: {
    /**
     * ⚠️ CHARGEUR PERSONNALISÉ — ajouté le 5 septembre 2026, quota Vercel épuisé.
     *
     * Les photos de Supabase Storage ne passent plus par `/_next/image` : le
     * quota d'optimisation du plan Hobby était consommé et l'optimiseur
     * répondait 402 pour toute transformation pas déjà en cache (sonde en
     * production : w=384 q=80 → 402, w=1920 q=85 → 402). Les vignettes déjà
     * en cache s'affichaient, la même photo ouverte en grand était cassée.
     *
     * Supabase redimensionne désormais lui-même — voir la docstring de
     * `src/lib/chargeur-image.ts` pour les tailles mesurées et pour ce que ce
     * chargeur NE détourne PAS (images locales, Unsplash, YouTube).
     *
     * ⚠️ `formats` ci-dessous ne s'applique plus aux images ainsi détournées :
     * c'est Supabase qui choisit, et il renvoie du WebP dès que le navigateur
     * l'annonce dans `Accept`. La ligne reste utile pour tout ce qui continue
     * de passer par l'optimiseur Vercel.
     */
    loader: 'custom',
    loaderFile: './src/lib/chargeur-image.ts',
    formats: ['image/avif', 'image/webp'],
    // ⚠️ OBLIGATOIRE depuis Next 16 : `qualities` n'autorise que [75] par
    // défaut, et l'optimiseur répond 400 pour toute autre valeur — donc une
    // image cassée, sans erreur de build ni message explicite.
    //
    // Le skill 12 impose quality={85} sur le hero et 80/75 sur les grilles.
    // Chaque valeur utilisée dans le code DOIT figurer ici.
    qualities: [75, 80, 85],
    /**
     * ⚠️ CAUSE RACINE du quota d'images épuisé — corrigé le 3 septembre 2026.
     *
     * Next 16 met une image optimisée en cache 4 h seulement (défaut
     * minimumCacheTTL = 14400 s). Passé ce délai, la MÊME image est
     * re-transformée à la requête suivante et recompte dans le quota Vercel.
     * Avec ~113 images servies à plusieurs largeurs, ça consomme des
     * centaines de transformations par jour : les 5 000/mois du plan Hobby
     * ont été épuisées, et /_next/image répondait 402 pour toute
     * transformation pas déjà en cache (photos neuves cassées, largeurs
     * mobiles cassées).
     *
     * Un an de cache : nos images sont du contenu statique dans Supabase
     * Storage, une même URL sert toujours les mêmes octets.
     *
     * ⚠️ CONSÉQUENCE À TENIR : ne JAMAIS réécrire une image en place sous le
     * même nom dans Storage — la version optimisée périmée resterait servie
     * un an. Toujours téléverser sous un nouveau nom de fichier, puis
     * repointer la référence (medias_emplacements, IMAGES, ou galeries_photos).
     */
    minimumCacheTTL: 31536000,
    // Breakpoints du skill 11 : 375 (iPhone SE) est la cible mobile la plus contraignante.
    deviceSizes: [375, 640, 768, 1024, 1280, 1920],
    // MIGRATION : `images.domains` a été supprimé en Next 16. remotePatterns
    // était déjà notre choix, rien à changer — mais tout exemple de skill
    // mentionnant `domains` est désormais invalide.
    remotePatterns: [
      {
        protocol: 'https',
        hostname: supabaseHost ?? '*.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
      {
        // ⚠️ TEMPORAIRE — photos de développement uniquement.
        // À RETIRER avant la mise en production, en même temps que l'entrée
        // correspondante dans la CSP (voir skill 22).
        //
        // Chemin ouvert : Unsplash sert son fonds sous DEUX formes selon
        // l'ancienneté — /photo-<id> et /reserve/<nom>.jpg. Restreindre à
        // l'une des deux écarte arbitrairement la moitié du catalogue.
        //
        // La garantie de licence ne repose pas sur le chemin mais sur l'HÔTE :
        // les visuels payants Unsplash+ sont servis depuis plus.unsplash.com,
        // qui n'apparaît nulle part dans cette liste ni dans la CSP.
        protocol: 'https',
        hostname: 'images.unsplash.com',
        pathname: '/**',
      },
      {
        // Miniatures YouTube des vidéos gérées depuis /admin/videos.
        // Chemin restreint à /vi/** : c'est la seule forme d'URL que
        // lib/utils/youtube.ts fabrique, inutile d'ouvrir tout l'hôte.
        protocol: 'https',
        hostname: 'i.ytimg.com',
        pathname: '/vi/**',
      },
    ],
  },

  /**
   * Redirections 301 — anciennes URLs de l'ancien site (GoDaddy, voir
   * CLAUDE.md § ko-lab.ca) toujours indexées par Google Search Console
   * (« Introuvable (404) », détecté le 17/10/2026). `/recruitment.php` et
   * `/recrutement.php` n'existent plus depuis la refonte ; le contenu
   * équivalent vit sur /carrieres.
   *
   * ⚠️ Ces chemins contiennent un point (`.php`) : le proxy (src/proxy.ts) les
   * exclut DÉJÀ de son matcher (`.*\\..*`), donc ils n'entrent jamais dans le
   * routage de langue next-intl — ces redirections s'appliquent directement,
   * sans interférence. `statusCode: 301` (Moved Permanently) pour que Google
   * mette à jour son index. Next 16 traduit `permanent: true` en 308
   * (Permanent Redirect) ; on force 301 explicitement, le code historique
   * que les crawlers et les caches intermédiaires gèrent le mieux.
   */
  async redirects() {
    return [
      {
        source: '/en/recruitment.php',
        destination: '/en/carrieres',
        statusCode: 301,
      },
      {
        source: '/fr/recrutement.php',
        destination: '/fr/carrieres',
        statusCode: 301,
      },
      // Sans préfixe de langue : le proxy exclut les chemins avec un point
      // (matcher `.*\\..*`), donc `/recruitment.php` et `/recrutement.php`
      // ne passent jamais par next-intl et provoquent un 500. Ces deux
      // entrées les interceptent avant que le routeur ne plante.
      {
        source: '/recruitment.php',
        destination: '/en/carrieres',
        statusCode: 301,
      },
      {
        source: '/recrutement.php',
        destination: '/fr/carrieres',
        statusCode: 301,
      },
      // Lot 2 — 6 anciennes URL .php signalées 404 par Search Console
      // le 21 nov. 2026 (vestiges de l'ancien site GoDaddy).
      {
        source: '/fr/location.php',
        destination: '/fr/location',
        statusCode: 301,
      },
      {
        source: '/en/contact.php',
        destination: '/en/contact',
        statusCode: 301,
      },
      {
        source: '/fr/contact.php',
        destination: '/fr/contact',
        statusCode: 301,
      },
      {
        source: '/en/services.php',
        destination: '/en/nos-capacites',
        statusCode: 301,
      },
      {
        source: '/en/custom-creations.php',
        destination: '/en/nos-capacites/le-lab',
        statusCode: 301,
      },
      {
        source: '/en/case-studies.php',
        destination: '/en/realisations',
        statusCode: 301,
      },
      {
        source: '/fr/services.php',
        destination: '/fr/nos-capacites',
        statusCode: 301,
      },
      // Canonique FAQ : next-intl redirige /faq → /fr/faq en 307
      // (temporaire), ce qui fait que Google choisit /faq comme
      // canonique au lieu de /fr/faq. Cette entrée intercepte /faq
      // AVANT le proxy et renvoie un vrai 301 permanent.
      {
        source: '/faq',
        destination: '/fr/faq',
        statusCode: 301,
      },
    ]
  },

  async headers() {
    return [
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      {
        // CORS restrictif sur les API — skill 25.
        source: '/api/:path*',
        headers: [
          // Lu directement, pas via lib/constantes.ts : un build incrémental
          // local (sans nettoyer .next) a servi une ancienne valeur en
          // silence après un changement de NEXT_PUBLIC_SITE_URL — reproduit
          // et vérifié le 19 août 2026. Sur un build propre le manifeste est
          // correct (confirmé en lisant .next/routes-manifest.json), mais ce
          // fichier n'a qu'une seule chance d'être juste en production : la
          // lecture la plus directe possible, sans dépendance à un import
          // cross-dossier, est le choix le plus sûr ici. Même valeur que
          // DOMAINE dans lib/constantes.ts — à changer aux DEUX endroits le
          // jour de la bascule de domaine (voir docs/bascule-domaine.md).
          { key: 'Access-Control-Allow-Origin', value: process.env.NEXT_PUBLIC_SITE_URL || 'https://ko-lab.ca' },
          { key: 'Access-Control-Allow-Methods', value: 'GET, POST, OPTIONS' },
          { key: 'Access-Control-Allow-Headers', value: 'Content-Type' },
        ],
      },
    ]
  },
}

// next-intl : le plugin injecte la config de requête dans le build.
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

export default withNextIntl(nextConfig)
