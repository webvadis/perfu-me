import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { mergeCheckedOffers, type CheckOffersResult } from "./offers-display";
import { brl } from "./format";
import { parseRoute, pathForRoute, perfumePath, resolveSlug, type Route } from "./routes";
import { CATS, PERFUMES, SPRITE_COLS, SPRITE_ROWS, type Category, type Perfume } from "./catalog";

type Stats = ApiResponse<typeof api, "perfumeStats">["stats"][number];
type Detail = ApiResponse<typeof api, "perfumeDetail">;
type Offer = Detail["offers"][number];
type User = { id: number; name: string; email: string };
type View =
  | { kind: "catalog" }
  | { kind: "detail"; id: string }
  | { kind: "favorites" }
  | { kind: "compare" }
  | { kind: "account" }
  | { kind: "not-found"; path: string };

const DEFAULT_TITLE = "perfu.me — descubra seu perfume";
const PERFUME_IDS = PERFUMES.map((p) => p.id);

// Converte a rota da URL na tela correspondente. Slug de perfume que
// não existe (ou é ambíguo sem a marca) vira "não encontrado" honesto,
// sem quebrar o app.
function viewFromRoute(route: Route): View {
  if (route.kind !== "detail") return route;
  const id = resolveSlug(route.slug, PERFUME_IDS);
  return id ? { kind: "detail", id } : { kind: "not-found", path: perfumePath(route.slug) };
}
function viewFromLocation(): View {
  return viewFromRoute(parseRoute(window.location.pathname));
}
function pathForView(view: View): string {
  return view.kind === "detail" ? perfumePath(view.id) : pathForRoute(view);
}
type Theme = "malbec" | "catppuccin" | "botanico" | "ambar";

const THEMES: { id: Theme; label: string }[] = [
  { id: "malbec", label: "Malbec" },
  { id: "catppuccin", label: "Catppuccin" },
  { id: "botanico", label: "Botânico" },
  { id: "ambar", label: "Âmbar" },
];

const STORES = ["Magalu", "Mercado Livre", "Amazon"];

// Foto do frasco recortada da folha de sprite do catálogo (10 frascos por
// folha). O contêiner é sempre quadrado, como as fotos originais.
function PerfumePhoto({
  perfume: p, label, className, style,
}: {
  perfume: Perfume;
  label: string | null;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={className}
      style={{
        display: "block",
        backgroundImage: `url(${p.img.sheet})`,
        backgroundSize: `${SPRITE_COLS * 100}% ${SPRITE_ROWS * 100}%`,
        backgroundPosition: `${(p.img.col * 100) / (SPRITE_COLS - 1)}% ${(p.img.row * 100) / (SPRITE_ROWS - 1)}%`,
        backgroundRepeat: "no-repeat",
        ...style,
      }}
    />
  );
}

function norm(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}
function priceLabel(p: Perfume): string {
  return `${brl(p.priceMin)} a ${brl(p.priceMax)}`;
}
function allNotes(p: Perfume): string[] {
  return [...p.top, ...p.heart, ...p.base];
}
function fmtDate(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function storeGuidance(p: Perfume): string[] {
  if (p.brand === "O Boticário") return ["Loja oficial: lojas físicas O Boticário e site oficial da marca.", "Também: revendedoras autorizadas (preço costuma ser menor em promoção)."];
  if (p.brand === "Natura") return ["Loja oficial: lojas Natura, consultoras e site oficial da marca.", "Também: revendedoras autorizadas (preço costuma ser menor em promoção)."];
  if (p.brand === "Eudora") return ["Loja oficial: lojas físicas Eudora e site oficial da marca.", "Também: representantes autorizadas (preço costuma ser menor em promoção)."];
  if (p.cat === "nacional") return [`Loja oficial: lojas físicas ${p.brand} e site oficial da marca no Brasil.`, "Também: perfumarias e farmácias brasileiras autorizadas."];
  if (p.cat === "arabe") return [
    "Perfumarias especializadas em árabes no Brasil (loja com CNPJ e nota fiscal).",
    "Marketplaces: só em lojas verificadas/oficiais, conferindo avaliações e procedência.",
    "Cuidado: preço muito abaixo da faixa costuma ser falsificação ou frasco menor.",
  ];
  return ["Sephora Brasil (lojas físicas e site).", "Época Cosméticos e Beleza na Web (sites brasileiros).", "Também: loja oficial da marca no Brasil, quando houver."];
}

/* Logomarca perfu.me (opção 1 escolhida, paleta Malbec): ícone quadrado
   arredondado com degradê marrom bem escuro → mogno → cobre, filete cobre,
   “p” em champanhe e três pontinhos de borrifada dourados; “.me” em cobre
   (--logo-accent por tema) e slogan “descubra seu perfume” em cinza bem
   visível (--logo-slogan por tema). */
function LogoMark({ size = 36 }: { size?: number }) {
  const gradientId = useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="perfu.me" className="shrink-0">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#160b06" />
          <stop offset="45%" stopColor="#3d1d10" />
          <stop offset="78%" stopColor="#6e3418" />
          <stop offset="100%" stopColor="#a86a32" />
        </linearGradient>
      </defs>
      <rect
        x="1.5"
        y="1.5"
        width="45"
        height="45"
        rx="13"
        fill={`url(#${gradientId})`}
        stroke="#b87333"
        strokeOpacity="0.55"
      />
      <text
        x="12"
        y="37"
        fontFamily="'Jost', system-ui, sans-serif"
        fontSize="31"
        fontWeight="700"
        fill="#f6e7ce"
      >
        p
      </text>
      <circle cx="34.5" cy="11" r="2.1" fill="#d9a55c" />
      <circle cx="40" cy="15.5" r="1.6" fill="#d9a55c" opacity="0.85" />
      <circle cx="36.5" cy="20" r="1.25" fill="#d9a55c" opacity="0.7" />
    </svg>
  );
}

function Logo({
  iconSize = 38,
  wordSize = 25,
  sloganSize = 8.5,
}: {
  iconSize?: number;
  wordSize?: number;
  sloganSize?: number;
}) {
  return (
    <span className="inline-flex items-center" style={{ gap: Math.round(iconSize * 0.26) }}>
      <LogoMark size={iconSize} />
      <span className="flex flex-col items-start leading-none">
        <span
          className="font-bold lowercase"
          style={{ fontSize: wordSize, letterSpacing: "-0.02em", color: "var(--text)", lineHeight: 1 }}
        >
          perfu<span style={{ color: "var(--logo-accent)" }}>.me</span>
        </span>
        <span
          className="font-semibold uppercase"
          style={{
            fontSize: sloganSize,
            letterSpacing: "0.24em",
            color: "var(--logo-slogan)",
            marginTop: Math.max(3, Math.round(wordSize * 0.16)),
            whiteSpace: "nowrap",
          }}
        >
          descubra seu perfume
        </span>
      </span>
    </span>
  );
}

export function App() {
  const queryClient = useQueryClient();
  // A tela inicial vem da URL: abrir /perfume/<slug> direto (link
  // colado, recarregar, compartilhar) mostra a ficha daquele perfume.
  const [view, setView] = useState<View>(viewFromLocation);
  const catalogScroll = useRef(0);
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem("perfumes-theme");
    // Temas removidos: quem tinha Noturno (escuro) cai no Catppuccin;
    // Rosé e qualquer valor desconhecido caem no Malbec, o novo padrão.
    // O efeito abaixo grava o tema válido por cima da preferência antiga.
    if (saved === "noturno") return "catppuccin";
    return THEMES.some((t) => t.id === saved) ? (saved as Theme) : "malbec";
  });
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("perfumes-token"));
  const [compare, setCompare] = useState<string[]>([]);

  const me = useQuery({
    queryKey: ["me", token],
    queryFn: () => api.me(token ? { token } : {}),
  });
  const user: User | null = me.data?.user ?? null;

  const statsQuery = useQuery({ queryKey: ["stats"], queryFn: () => api.perfumeStats({}) });
  const statsById = useMemo(() => {
    const map = new Map<string, Stats>();
    for (const s of statsQuery.data?.stats ?? []) map.set(s.perfumeId, s);
    return map;
  }, [statsQuery.data]);

  const favoritesQuery = useQuery({
    queryKey: ["favorites", token],
    queryFn: () => api.myFavorites(token ? { token } : {}),
  });
  const favoriteIds = useMemo(
    () => new Set(favoritesQuery.data?.perfumeIds ?? []),
    [favoritesQuery.data],
  );

  const setFavorite = useMutation({
    mutationFn: (args: { perfumeId: string; favorite: boolean }) =>
      api.setFavorite({ token: token ?? "", ...args }),
    onMutate: async ({ perfumeId, favorite }) => {
      await queryClient.cancelQueries({ queryKey: ["favorites", token] });
      queryClient.setQueryData<{ perfumeIds: string[] }>(["favorites", token], (prev) => {
        const ids = prev?.perfumeIds ?? [];
        return {
          perfumeIds: favorite
            ? [perfumeId, ...ids.filter((id) => id !== perfumeId)]
            : ids.filter((id) => id !== perfumeId),
        };
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["favorites", token] }),
  });

  useEffect(() => {
    localStorage.setItem("perfumes-theme", theme);
  }, [theme]);

  // URL canônica na chegada: apelido sem a marca, caixa alta ou barra
  // no fim são reescritos para /perfume/<id> sem criar entrada nova no
  // histórico (voltar continua levando para onde a pessoa estava).
  useEffect(() => {
    const canonical = pathForView(viewFromLocation());
    if (canonical !== window.location.pathname && view.kind !== "not-found") {
      window.history.replaceState(null, "", canonical);
    }
    // Só na montagem: depois disso quem manda na URL é o go/popstate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Voltar/avançar do navegador troca a tela conforme a URL, sem
  // recarregar a página.
  useEffect(() => {
    const onPopState = () => {
      const next = viewFromLocation();
      setView(next);
      window.scrollTo({ top: next.kind === "catalog" ? catalogScroll.current : 0 });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const selected = view.kind === "detail" ? PERFUMES.find((p) => p.id === view.id) : undefined;

  // Título da aba: nome do perfume na ficha, padrão nas outras telas.
  useEffect(() => {
    document.title = selected
      ? `${selected.name} — ${selected.brand} | perfu.me`
      : view.kind === "not-found"
        ? "Perfume não encontrado | perfu.me"
        : DEFAULT_TITLE;
  }, [selected, view.kind]);

  function go(next: View) {
    if (view.kind === "catalog" && next.kind !== "catalog") {
      catalogScroll.current = window.scrollY;
    }
    const path = pathForView(next);
    if (path !== window.location.pathname) {
      window.history.pushState(null, "", path);
    }
    setView(next);
    window.scrollTo({ top: next.kind === "catalog" ? catalogScroll.current : 0 });
  }
  function saveSession(newToken: string) {
    localStorage.setItem("perfumes-token", newToken);
    setToken(newToken);
    queryClient.invalidateQueries({ queryKey: ["me"] });
  }
  function clearSession() {
    localStorage.removeItem("perfumes-token");
    setToken(null);
    queryClient.invalidateQueries({ queryKey: ["me"] });
  }
  function toggleCompare(id: string) {
    setCompare((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 3 ? prev : [...prev, id]));
  }
  function toggleFavorite(id: string) {
    if (!token) {
      go({ kind: "account" });
      return;
    }
    setFavorite.mutate({ perfumeId: id, favorite: !favoriteIds.has(id) });
  }

  return (
    <div className="app" data-theme={theme}>
      <div aria-hidden="true" style={{ height: "env(safe-area-inset-top)", background: "var(--bg)" }} />
      <header
        className="sticky top-0 z-40 border-b pt-safe"
        style={{ background: "var(--nav)", borderColor: "var(--border)", backdropFilter: "blur(10px)" }}
      >
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2">
          <button
            type="button"
            onClick={() => go({ kind: "catalog" })}
            className="shrink-0 py-1"
            aria-label="perfu.me — ir para o catálogo"
          >
            {/* Logo menor no celular para o seletor de tema caber sem cortar o nome */}
            <span className="sm:hidden">
              <Logo iconSize={32} wordSize={21} sloganSize={7} />
            </span>
            <span className="hidden sm:inline-flex">
              <Logo />
            </span>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <label className="sr-only" htmlFor="theme-select">Tema</label>
            <select
              id="theme-select"
              value={theme}
              onChange={(e) => setTheme(e.target.value as Theme)}
              className="w-[7.6rem] shrink-0 rounded-full border px-2 text-sm sm:w-auto sm:px-3"
              style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
            >
              {THEMES.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => go({ kind: "account" })}
              className="rounded-full px-3 text-sm font-semibold sm:px-4"
              style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            >
              {user ? user.name.split(" ")[0] : "Entrar"}
            </button>
          </div>
        </div>
        <nav className="border-t" style={{ borderColor: "var(--border)" }} aria-label="Navegação principal">
          <div className="mx-auto grid max-w-6xl grid-cols-4 px-2 sm:px-4">
            <NavButton label="Catálogo" withLogo active={view.kind === "catalog" || view.kind === "detail"} onClick={() => go({ kind: "catalog" })} />
            <NavButton
              label={favoriteIds.size ? `Favoritos (${favoriteIds.size})` : "Favoritos"}
              active={view.kind === "favorites"}
              onClick={() => go({ kind: "favorites" })}
            />
            <NavButton
              label={compare.length ? `Comparar (${compare.length})` : "Comparar"}
              active={view.kind === "compare"}
              onClick={() => go({ kind: "compare" })}
            />
            <NavButton label={user ? "Minha conta" : "Entrar"} active={view.kind === "account"} onClick={() => go({ kind: "account" })} />
          </div>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-12">
        {/* O catálogo fica montado (escondido fora dele) para busca,
            filtros e rolagem sobreviverem à ida à ficha e à volta. */}
        <div hidden={view.kind !== "catalog"}>
          <Catalog
            statsById={statsById}
            compare={compare}
            favoriteIds={favoriteIds}
            onToggleCompare={toggleCompare}
            onToggleFavorite={toggleFavorite}
            onOpen={(id) => go({ kind: "detail", id })}
          />
        </div>
        {view.kind === "not-found" && (
          <section className="py-16 text-center">
            <h1 className="serif text-3xl font-bold">Perfume não encontrado</h1>
            <p className="mx-auto mt-2 max-w-md text-sm" style={{ color: "var(--dim)" }}>
              O endereço <span className="font-semibold">{view.path}</span> não corresponde a
              nenhum perfume do catálogo. Confira a grafia ou procure pelo nome na busca.
            </p>
            <button
              type="button"
              className="mt-5 rounded-full px-5 font-semibold"
              style={{ background: "var(--accent)", color: "var(--on-accent)" }}
              onClick={() => go({ kind: "catalog" })}
            >
              Voltar ao catálogo
            </button>
          </section>
        )}
        {view.kind === "favorites" && (
          <Favorites
            user={user}
            favoriteIds={favoritesQuery.data?.perfumeIds ?? []}
            loading={favoritesQuery.isPending}
            statsById={statsById}
            compare={compare}
            onToggleCompare={toggleCompare}
            onToggleFavorite={toggleFavorite}
            onOpen={(id) => go({ kind: "detail", id })}
            onBrowse={() => go({ kind: "catalog" })}
            onRequireLogin={() => go({ kind: "account" })}
          />
        )}
        {view.kind === "detail" && selected && (
          <PerfumeDetail
            key={selected.id}
            perfume={selected}
            token={token}
            user={user}
            inCompare={compare.includes(selected.id)}
            isFavorite={favoriteIds.has(selected.id)}
            onToggleCompare={() => toggleCompare(selected.id)}
            onToggleFavorite={() => toggleFavorite(selected.id)}
            onOpen={(id) => go({ kind: "detail", id })}
            onBack={() => go({ kind: "catalog" })}
            onRequireLogin={() => go({ kind: "account" })}
          />
        )}
        {view.kind === "compare" && (
          <Compare
            ids={compare}
            statsById={statsById}
            favoriteIds={favoriteIds}
            onToggleFavorite={toggleFavorite}
            onRemove={toggleCompare}
            onClear={() => setCompare([])}
            onOpen={(id) => go({ kind: "detail", id })}
            onBrowse={() => go({ kind: "catalog" })}
          />
        )}
        {view.kind === "account" && (
          <Account
            user={user}
            token={token}
            favoritesCount={favoriteIds.size}
            onOpenFavorites={() => go({ kind: "favorites" })}
            onSession={(t) => { saveSession(t); go({ kind: "catalog" }); }}
            onLogout={clearSession}
          />
        )}
      </main>
    </div>
  );
}

function NavButton({
  label, active, onClick, withLogo = false,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  withLogo?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className="flex items-center justify-center gap-1.5 whitespace-nowrap py-3 text-[13px] font-semibold sm:text-sm"
      style={{ color: active ? "var(--accent)" : "var(--dim)" }}
    >
      {withLogo && <LogoMark size={20} />}
      {label}
    </button>
  );
}

function Stars({ value, size = "text-base" }: { value: number | null; size?: string }) {
  if (value == null) return <span className="text-sm" style={{ color: "var(--dim)" }}>Sem avaliações ainda</span>;
  const full = Math.round(value);
  return (
    <span className={size} style={{ color: "var(--gold)" }} aria-label={`Nota média ${value.toFixed(1)} de 5`}>
      {"★".repeat(full)}<span style={{ color: "var(--border)" }}>{"★".repeat(5 - full)}</span>
      <span className="ml-1 text-sm font-semibold" style={{ color: "var(--text)" }}>{value.toFixed(1)}</span>
    </span>
  );
}

function HeartIcon({ filled, size = 20 }: { filled: boolean; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={filled ? "var(--heart)" : "none"}
      stroke={filled ? "var(--heart)" : "currentColor"}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
    </svg>
  );
}

function FavoriteButton({
  perfumeName, isFavorite, onToggle, overlay = false,
}: {
  perfumeName: string;
  isFavorite: boolean;
  onToggle: () => void;
  overlay?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isFavorite}
      aria-label={isFavorite ? `Remover ${perfumeName} dos favoritos` : `Favoritar ${perfumeName}`}
      title={isFavorite ? "Remover dos favoritos" : "Favoritar"}
      className={
        overlay
          ? "absolute right-2 top-2 z-10 flex h-10 w-10 items-center justify-center rounded-full shadow"
          : "flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
      }
      style={{
        background: "var(--surface)",
        color: "var(--dim)",
        border: "1px solid var(--border)",
      }}
    >
      <HeartIcon filled={isFavorite} />
    </button>
  );
}

const PRICE_RANGES: { label: string; min: number; max: number }[] = [
  { label: "Até R$ 200", min: 0, max: 200 },
  { label: "R$ 200 a R$ 400", min: 200, max: 400 },
  { label: "R$ 400 a R$ 700", min: 400, max: 700 },
  { label: "R$ 700 a R$ 1.000", min: 700, max: 1000 },
  { label: "Acima de R$ 1.000", min: 1000, max: 99999 },
];

function topEntries(counts: Map<string, number>, n: number): [string, number][] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "pt-BR")).slice(0, n);
}

function Catalog({
  statsById, compare, favoriteIds, onToggleCompare, onToggleFavorite, onOpen,
}: {
  statsById: Map<string, Stats>;
  compare: string[];
  favoriteIds: Set<string>;
  onToggleCompare: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "">("");
  const [brand, setBrand] = useState("");
  const [gender, setGender] = useState("");
  const [priceIdx, setPriceIdx] = useState("");
  const [accord, setAccord] = useState("");
  const [note, setNote] = useState("");
  const [sort, setSort] = useState("relevancia");
  const [grid, setGrid] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [visible, setVisible] = useState(48);

  useEffect(() => {
    setVisible(48);
  }, [q, cat, brand, gender, priceIdx, accord, note, sort]);

  const brands = useMemo(
    () => [...new Set(PERFUMES.map((p) => p.brand))].sort((a, b) => a.localeCompare(b, "pt-BR")),
    [],
  );
  const accordChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of PERFUMES) for (const a of p.accords) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
    return topEntries(counts, 14);
  }, []);
  const noteChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of PERFUMES) for (const n of allNotes(p)) counts.set(n, (counts.get(n) ?? 0) + 1);
    return topEntries(counts, 14);
  }, []);

  const results = useMemo(() => {
    const query = norm(q.trim());
    const range = priceIdx === "" ? null : PRICE_RANGES[Number(priceIdx)];
    const filtered = PERFUMES.filter((p) => {
      if (cat && p.cat !== cat) return false;
      if (brand && p.brand !== brand) return false;
      if (gender && p.gender !== gender) return false;
      if (range && (p.priceMax < range.min || p.priceMin > range.max)) return false;
      if (accord && !p.accords.some((a) => a.name === accord)) return false;
      if (note && !allNotes(p).includes(note)) return false;
      if (query) {
        const hay = norm([p.name, p.brand, p.family, ...p.accords.map((a) => a.name), ...allNotes(p)].join(" "));
        if (!query.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sort === "preco-menor") sorted.sort((a, b) => a.priceMin - b.priceMin);
    else if (sort === "preco-maior") sorted.sort((a, b) => b.priceMax - a.priceMax);
    else if (sort === "nome") sorted.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    else if (sort === "nota") sorted.sort((a, b) => (statsById.get(b.id)?.ratingAvg ?? -1) - (statsById.get(a.id)?.ratingAvg ?? -1));
    return sorted;
  }, [q, cat, brand, gender, priceIdx, accord, note, sort, statsById]);

  const selectStyle = { background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" } as const;

  return (
    <section>
      <div className="py-5">
        <h1 className="serif text-3xl font-bold">Perfumes para comprar no Brasil</h1>
        <p className="mt-1 text-sm" style={{ color: "var(--dim)" }}>
          Perfumes nacionais, árabes e designer, com preço de referência e avaliações de quem usa.
        </p>
      </div>

      <div className="flex gap-2">
        <label className="sr-only" htmlFor="search">Pesquisar perfume, marca, nota ou acorde</label>
        <input
          id="search"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nome, marca, nota ou acorde…"
          className="min-w-0 flex-1 rounded-full border px-4"
          style={selectStyle}
        />
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          aria-expanded={showFilters}
          className="rounded-full border px-4 font-semibold"
          style={selectStyle}
        >
          Filtros
        </button>
        <button
          type="button"
          onClick={() => setGrid((v) => !v)}
          aria-label={grid ? "Ver em lista" : "Ver em grade"}
          className="rounded-full border px-4 font-semibold"
          style={selectStyle}
        >
          {grid ? "Lista" : "Grade"}
        </button>
      </div>

      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Categorias">
        <Chip label="Todos" active={cat === ""} onClick={() => setCat("")} />
        {(Object.keys(CATS) as Category[]).map((c) => (
          <Chip
            key={c}
            label={`${CATS[c].label} (${PERFUMES.filter((p) => p.cat === c).length})`}
            active={cat === c}
            onClick={() => setCat(cat === c ? "" : c)}
          />
        ))}
      </div>

      {showFilters && (
        <div className="mt-4 space-y-4 rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <FilterSelect id="f-brand" label="Marca" value={brand} onChange={setBrand} options={brands} allLabel="Todas as marcas" />
            <FilterSelect id="f-gender" label="Gênero" value={gender} onChange={setGender} options={["Feminino", "Masculino", "Unissex"]} allLabel="Todos" />
            <div>
              <label htmlFor="f-price" className="mb-1 block text-sm font-semibold">Faixa de preço</label>
              <select id="f-price" value={priceIdx} onChange={(e) => setPriceIdx(e.target.value)} className="w-full rounded-xl border px-3" style={selectStyle}>
                <option value="">Qualquer preço</option>
                {PRICE_RANGES.map((r, i) => (
                  <option key={r.label} value={i}>{r.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="f-sort" className="mb-1 block text-sm font-semibold">Ordenar por</label>
              <select id="f-sort" value={sort} onChange={(e) => setSort(e.target.value)} className="w-full rounded-xl border px-3" style={selectStyle}>
                <option value="relevancia">Relevância</option>
                <option value="nota">Melhor avaliados</option>
                <option value="preco-menor">Menor preço</option>
                <option value="preco-maior">Maior preço</option>
                <option value="nome">Nome (A–Z)</option>
              </select>
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">Acordes em destaque</p>
            <div className="flex flex-wrap gap-2">
              {accordChips.map(([name, count]) => (
                <Chip key={name} label={`${name} · ${count}`} active={accord === name} onClick={() => setAccord(accord === name ? "" : name)} />
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">Notas em destaque</p>
            <div className="flex flex-wrap gap-2">
              {noteChips.map(([name, count]) => (
                <Chip key={name} label={`${name} · ${count}`} active={note === name} onClick={() => setNote(note === name ? "" : name)} />
              ))}
            </div>
          </div>
        </div>
      )}

      <p className="mt-5 text-sm" role="status" style={{ color: "var(--dim)" }}>
        {results.length} {results.length === 1 ? "perfume encontrado" : "perfumes encontrados"}
        {compare.length > 0 && ` · ${compare.length} selecionado${compare.length > 1 ? "s" : ""} para comparar`}
      </p>

      {results.length === 0 ? (
        <div className="py-16 text-center">
          <p className="serif text-2xl font-semibold">Nenhum perfume com esses filtros</p>
          <p className="mt-2 text-sm" style={{ color: "var(--dim)" }}>Tente outra busca ou limpe os filtros.</p>
          <button
            type="button"
            className="mt-4 rounded-full px-5 font-semibold"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            onClick={() => { setQ(""); setCat(""); setBrand(""); setGender(""); setPriceIdx(""); setAccord(""); setNote(""); }}
          >
            Limpar filtros
          </button>
        </div>
      ) : (
        <>
        <div className={grid ? "mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" : "mt-3 space-y-3"}>
          {results.slice(0, visible).map((p) => (
            <PerfumeCard
              key={p.id}
              perfume={p}
              stats={statsById.get(p.id)}
              grid={grid}
              inCompare={compare.includes(p.id)}
              compareFull={compare.length >= 3}
              isFavorite={favoriteIds.has(p.id)}
              onToggleCompare={() => onToggleCompare(p.id)}
              onToggleFavorite={() => onToggleFavorite(p.id)}
              onOpen={() => onOpen(p.id)}
            />
          ))}
        </div>
        {visible < results.length && (
          <div className="mt-6 text-center">
            <p className="mb-2 text-sm" style={{ color: "var(--dim)" }}>
              Mostrando {Math.min(visible, results.length)} de {results.length}
            </p>
            <button
              type="button"
              onClick={() => setVisible((v) => v + 48)}
              className="rounded-full border px-6 font-semibold"
              style={selectStyle}
            >
              Mostrar mais perfumes
            </button>
          </div>
        )}
        </>
      )}
    </section>
  );
}

function Favorites({
  user, favoriteIds, loading, statsById, compare, onToggleCompare, onToggleFavorite, onOpen, onBrowse, onRequireLogin,
}: {
  user: User | null;
  favoriteIds: string[];
  loading: boolean;
  statsById: Map<string, Stats>;
  compare: string[];
  onToggleCompare: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onOpen: (id: string) => void;
  onBrowse: () => void;
  onRequireLogin: () => void;
}) {
  const items = favoriteIds
    .map((id) => PERFUMES.find((p) => p.id === id))
    .filter((p): p is Perfume => !!p);

  if (!user) {
    return (
      <section className="py-16 text-center">
        <div className="flex justify-center" style={{ color: "var(--heart)" }}>
          <HeartIcon filled size={44} />
        </div>
        <h1 className="serif mt-3 text-3xl font-bold">Meus favoritos</h1>
        <p className="mx-auto mt-2 max-w-md text-sm" style={{ color: "var(--dim)" }}>
          Entre na sua conta para guardar seus perfumes favoritos e encontrá-los aqui em qualquer aparelho.
        </p>
        <button
          type="button"
          onClick={onRequireLogin}
          className="mt-4 rounded-full px-5 font-semibold"
          style={{ background: "var(--accent)", color: "var(--on-accent)" }}
        >
          Entrar ou criar conta
        </button>
      </section>
    );
  }

  return (
    <section className="py-5">
      <h1 className="serif text-3xl font-bold">Meus favoritos</h1>
      <p className="mt-1 text-sm" role="status" style={{ color: "var(--dim)" }}>
        {loading
          ? "Carregando seus favoritos…"
          : items.length === 0
            ? "Nenhum perfume favoritado ainda."
            : `${items.length} ${items.length === 1 ? "perfume favoritado" : "perfumes favoritados"}, do mais recente para o mais antigo.`}
      </p>
      {!loading && items.length === 0 ? (
        <div className="py-14 text-center">
          <div className="flex justify-center" style={{ color: "var(--dim)" }}>
            <HeartIcon filled={false} size={44} />
          </div>
          <p className="serif mt-3 text-2xl font-semibold">Toque no coração para favoritar</p>
          <p className="mx-auto mt-2 max-w-md text-sm" style={{ color: "var(--dim)" }}>
            Nos cards do catálogo e na página de cada perfume, o coração guarda o perfume aqui, ligado à sua conta.
          </p>
          <button
            type="button"
            onClick={onBrowse}
            className="mt-4 rounded-full px-5 font-semibold"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
          >
            Explorar o catálogo
          </button>
        </div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((p) => (
            <PerfumeCard
              key={p.id}
              perfume={p}
              stats={statsById.get(p.id)}
              grid
              inCompare={compare.includes(p.id)}
              compareFull={compare.length >= 3}
              isFavorite
              onToggleCompare={() => onToggleCompare(p.id)}
              onToggleFavorite={() => onToggleFavorite(p.id)}
              onOpen={() => onOpen(p.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="rounded-full px-4 text-sm font-semibold"
      style={{
        background: active ? "var(--accent)" : "var(--chip)",
        color: active ? "var(--on-accent)" : "var(--text)",
      }}
    >
      {label}
    </button>
  );
}

function FilterSelect({
  id, label, value, onChange, options, allLabel,
}: {
  id: string; label: string; value: string; onChange: (v: string) => void; options: string[]; allLabel: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded-xl border px-3"
        style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </div>
  );
}

function PerfumeCard({
  perfume: p, stats, grid, inCompare, compareFull, isFavorite, onToggleCompare, onToggleFavorite, onOpen,
}: {
  perfume: Perfume;
  stats?: Stats;
  grid: boolean;
  inCompare: boolean;
  compareFull: boolean;
  isFavorite: boolean;
  onToggleCompare: () => void;
  onToggleFavorite: () => void;
  onOpen: () => void;
}) {
  return (
    <article
      className={`relative overflow-hidden rounded-2xl border ${grid ? "" : "flex flex-wrap"}`}
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
    >
      {grid && (
        <FavoriteButton perfumeName={p.name} isFavorite={isFavorite} onToggle={onToggleFavorite} overlay />
      )}
      <button type="button" onClick={onOpen} className={grid ? "block w-full text-left" : "flex min-w-0 flex-1 basis-full text-left"} aria-label={`Ver ${p.brand} ${p.name}`}>
        <PerfumePhoto
          perfume={p}
          label={`Frasco de ${p.brand} ${p.name}`}
          className={grid ? "aspect-square w-full" : "h-32 w-32 shrink-0"}
        />
        <span className="block min-w-0 p-3">
          <span className="block text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--gold)" }}>
            {CATS[p.cat].sing} · {p.gender}
          </span>
          <span className="serif block truncate text-xl font-bold leading-tight">{p.name}</span>
          <span className="block text-sm" style={{ color: "var(--dim)" }}>{p.brand} · {p.year}</span>
          <span className="mt-1 block"><Stars value={stats?.ratingAvg ?? null} /></span>
          <span className="mt-1 block text-sm font-semibold">{priceLabel(p)}</span>
          <span className="block text-xs" style={{ color: "var(--dim)" }}>Disponível no Brasil</span>
        </span>
      </button>
      <div className={grid ? "px-3 pb-3" : "flex w-full items-center justify-between px-3 pb-3"}>
        {!grid && (
          <FavoriteButton perfumeName={p.name} isFavorite={isFavorite} onToggle={onToggleFavorite} />
        )}
        <button
          type="button"
          onClick={onToggleCompare}
          disabled={!inCompare && compareFull}
          aria-pressed={inCompare}
          aria-label={`${inCompare ? "Remover" : "Adicionar"} ${p.name} ${inCompare ? "da" : "à"} comparação`}
          className="rounded-full px-3 text-sm font-semibold disabled:opacity-40"
          style={{
            background: inCompare ? "var(--accent)" : "var(--chip)",
            color: inCompare ? "var(--on-accent)" : "var(--text)",
          }}
        >
          {inCompare ? "✓ Comparando" : "+ Comparar"}
        </button>
      </div>
    </article>
  );
}

type DetailTab = "geral" | "desempenho" | "comentarios" | "lojas";

const SCALE_LABELS: Record<string, string[]> = {
  intensity: ["Suave", "Leve", "Moderada", "Forte", "Intensa"],
  projection: ["Íntima", "Discreta", "Moderada", "Ampla", "Enorme"],
  longevity: ["Até 2h", "2–4h", "4–6h", "6–10h", "Mais de 10h"],
};

function PerfumeDetail({
  perfume: p, token, user, inCompare, isFavorite, onToggleCompare, onToggleFavorite, onOpen, onBack, onRequireLogin,
}: {
  perfume: Perfume;
  token: string | null;
  user: User | null;
  inCompare: boolean;
  isFavorite: boolean;
  onToggleCompare: () => void;
  onToggleFavorite: () => void;
  onOpen: (id: string) => void;
  onBack: () => void;
  onRequireLogin: () => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<DetailTab>("geral");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    const url = `${window.location.origin}${perfumePath(p.id)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Sem permissão de clipboard (contexto antigo/inseguro): caminho
      // clássico com campo temporário.
      const field = document.createElement("textarea");
      field.value = url;
      field.style.position = "fixed";
      field.style.opacity = "0";
      document.body.appendChild(field);
      field.select();
      document.execCommand("copy");
      field.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  const detail = useQuery({
    queryKey: ["detail", p.id, token],
    queryFn: () => api.perfumeDetail(token ? { perfumeId: p.id, token } : { perfumeId: p.id }),
  });
  const data = detail.data;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["detail", p.id] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };

  // O resultado da verificação entra no cache do detalhe na hora, sem
  // depender do refetch: se ele atrasar ou falhar, a aba continua
  // mostrando as ofertas recém-gravadas (e a data da verificação).
  const onOffersChecked = (result: CheckOffersResult) => {
    queryClient.setQueryData<Detail>(["detail", p.id, token], (old) => {
      if (!old) return old;
      const offers = mergeCheckedOffers(old.offers, result);
      if (!offers) return old;
      return { ...old, offers, offersCheckedAt: result.checkedAt, offersVerified: true };
    });
    invalidate();
  };

  const vote = useMutation({
    mutationFn: (patch: { rating?: number; intensity?: number; projection?: number; longevity?: number }) =>
      api.vote({ token: token ?? "", perfumeId: p.id, ...patch }),
    onSuccess: () => { setNotice("Voto registrado. Obrigado!"); invalidate(); },
    onError: (e) => setNotice(e instanceof Error ? e.message : "Não foi possível registrar o voto."),
  });

  const similar = useMemo(() => {
    const myAccords = new Set(p.accords.map((a) => a.name));
    return PERFUMES.filter((o) => o.id !== p.id)
      .map((o) => ({ o, shared: o.accords.filter((a) => myAccords.has(a.name)).length }))
      .filter((x) => x.shared > 0)
      .sort((a, b) => b.shared - a.shared)
      .slice(0, 4)
      .map((x) => x.o);
  }, [p]);

  const tabs: { id: DetailTab; label: string }[] = [
    { id: "geral", label: "Visão geral" },
    { id: "desempenho", label: "Desempenho" },
    { id: "comentarios", label: `Comentários${data ? ` (${data.comments.length})` : ""}` },
    { id: "lojas", label: "Onde comprar" },
  ];

  return (
    <section className="py-4">
      <button type="button" onClick={onBack} className="font-semibold" style={{ color: "var(--accent)" }}>
        ← Voltar ao catálogo
      </button>

      <div className="mt-3 grid gap-5 md:grid-cols-[320px_1fr]">
        <PerfumePhoto
          perfume={p}
          label={`Frasco de ${p.brand} ${p.name}`}
          className="w-full rounded-3xl border"
          style={{ borderColor: "var(--border)", aspectRatio: "1 / 1" }}
        />
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--gold)" }}>
            {CATS[p.cat].sing} · {p.gender} · {p.origin} · {p.year}
          </p>
          <h1 className="serif text-4xl font-bold leading-tight">{p.name}</h1>
          <p className="text-lg" style={{ color: "var(--dim)" }}>{p.brand} · {p.family}</p>
          <div className="mt-2 flex items-center gap-2">
            <Stars value={data?.stats.ratingAvg ?? null} size="text-xl" />
            <span className="text-sm" style={{ color: "var(--dim)" }}>
              {data && data.stats.ratingCount > 0
                ? `${data.stats.ratingCount} ${data.stats.ratingCount === 1 ? "avaliação" : "avaliações"}`
                : "seja o primeiro a avaliar"}
            </span>
          </div>
          <p className="mt-3 text-xl font-semibold">{priceLabel(p)}</p>
          <p className="text-sm" style={{ color: "var(--dim)" }}>Faixa de referência no Brasil para o frasco padrão.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onToggleFavorite}
              aria-pressed={isFavorite}
              aria-label={isFavorite ? `Remover ${p.name} dos favoritos` : `Favoritar ${p.name}`}
              className="inline-flex items-center gap-2 rounded-full px-4 font-semibold"
              style={{
                background: isFavorite ? "var(--chip)" : "var(--surface)",
                color: "var(--text)",
                border: "1px solid var(--border)",
              }}
            >
              <HeartIcon filled={isFavorite} size={18} />
              {isFavorite ? "Favoritado" : "Favoritar"}
            </button>
            <button
              type="button"
              onClick={onToggleCompare}
              aria-pressed={inCompare}
              className="rounded-full px-4 font-semibold"
              style={{ background: inCompare ? "var(--accent)" : "var(--chip)", color: inCompare ? "var(--on-accent)" : "var(--text)" }}
            >
              {inCompare ? "✓ Na comparação" : "+ Comparar"}
            </button>
            <button
              type="button"
              onClick={() => setTab("lojas")}
              className="rounded-full px-4 font-semibold"
              style={{ background: "var(--accent)", color: "var(--on-accent)" }}
            >
              Ver onde comprar
            </button>
            <button
              type="button"
              onClick={copyLink}
              aria-label={`Copiar link de ${p.brand} ${p.name}`}
              className="rounded-full px-4 font-semibold"
              style={{
                background: copied ? "var(--chip)" : "var(--surface)",
                color: "var(--text)",
                border: "1px solid var(--border)",
              }}
            >
              {copied ? "✓ Link copiado" : "Copiar link"}
            </button>
          </div>
          {notice && <p role="status" className="mt-3 text-sm font-semibold" style={{ color: "var(--accent)" }}>{notice}</p>}
        </div>
      </div>

      <div className="mt-6 flex gap-1 overflow-x-auto border-b" style={{ borderColor: "var(--border)" }} role="tablist" aria-label="Seções do perfume">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className="whitespace-nowrap px-4 py-2 font-semibold"
            style={{
              color: tab === t.id ? "var(--accent)" : "var(--dim)",
              borderBottom: tab === t.id ? "3px solid var(--accent)" : "3px solid transparent",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {detail.isPending && <p className="py-8 text-sm" style={{ color: "var(--dim)" }}>Carregando avaliações e comentários…</p>}
      {detail.error && (
        <p className="py-8 text-sm" role="alert">
          Não foi possível carregar as avaliações agora.{" "}
          <button type="button" className="font-semibold underline" onClick={() => detail.refetch()}>Tentar de novo</button>
        </p>
      )}

      {tab === "geral" && (
        <div className="grid gap-8 py-6 md:grid-cols-2">
          <div>
            <h2 className="serif text-2xl font-bold">Sobre</h2>
            <p className="mt-2 leading-relaxed">{p.desc}</p>
            <h3 className="serif mt-6 text-xl font-bold">Pirâmide olfativa</h3>
            <NoteRow label="Notas de topo" notes={p.top} />
            <NoteRow label="Notas de coração" notes={p.heart} />
            <NoteRow label="Notas de fundo" notes={p.base} />
          </div>
          <div>
            <h2 className="serif text-2xl font-bold">Acordes principais</h2>
            <div className="mt-3 space-y-3">
              {p.accords.map((a) => (
                <div key={a.name}>
                  <div className="flex justify-between text-sm">
                    <span className="font-semibold capitalize">{a.name}</span>
                    <span style={{ color: "var(--dim)" }}>{a.weight}%</span>
                  </div>
                  <div className="mt-1 h-2.5 overflow-hidden rounded-full" style={{ background: "var(--chip)" }}>
                    <div className="h-full rounded-full" style={{ width: `${a.weight}%`, background: `linear-gradient(90deg, ${p.c2}, ${p.c1})` }} />
                  </div>
                </div>
              ))}
            </div>
            {similar.length > 0 && (
              <>
                <h3 className="serif mt-8 text-xl font-bold">Quem gosta, também olha</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  {similar.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onOpen(s.id)}
                      className="flex items-center gap-3 rounded-2xl border p-2 text-left"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                      aria-label={`Ver ${s.brand} ${s.name}`}
                    >
                      <PerfumePhoto perfume={s} label={null} className="h-14 w-14 shrink-0 rounded-xl" />
                      <span className="min-w-0">
                        <span className="serif block truncate text-lg font-bold leading-tight">{s.name}</span>
                        <span className="block text-xs" style={{ color: "var(--dim)" }}>{s.brand}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === "desempenho" && data && (
        <div className="py-6">
          <h2 className="serif text-2xl font-bold">Desempenho votado pelos usuários</h2>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <PerfBar label="Intensidade" avg={data.stats.intensityAvg} count={data.stats.intensityCount} labels={SCALE_LABELS.intensity ?? []} />
            <PerfBar label="Projeção" avg={data.stats.projectionAvg} count={data.stats.projectionCount} labels={SCALE_LABELS.projection ?? []} />
            <PerfBar label="Duração" avg={data.stats.longevityAvg} count={data.stats.longevityCount} labels={SCALE_LABELS.longevity ?? []} />
          </div>

          {user ? (
            <div className="mt-8 rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
              <h3 className="serif text-xl font-bold">Sua avaliação</h3>
              <div className="mt-3">
                <p className="text-sm font-semibold">Nota geral</p>
                <div className="mt-1 flex gap-1" role="group" aria-label="Sua nota de 1 a 5 estrelas">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={vote.isPending}
                      onClick={() => vote.mutate({ rating: n })}
                      aria-label={`Dar nota ${n} de 5`}
                      aria-pressed={data.myVote?.rating === n}
                      className="px-2 text-3xl leading-none"
                      style={{ color: (data.myVote?.rating ?? 0) >= n ? "var(--gold)" : "var(--border)" }}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>
              <ScaleVote label="Intensidade" labels={SCALE_LABELS.intensity ?? []} value={data.myVote?.intensity ?? null} disabled={vote.isPending} onVote={(v) => vote.mutate({ intensity: v })} />
              <ScaleVote label="Projeção" labels={SCALE_LABELS.projection ?? []} value={data.myVote?.projection ?? null} disabled={vote.isPending} onVote={(v) => vote.mutate({ projection: v })} />
              <ScaleVote label="Duração na pele" labels={SCALE_LABELS.longevity ?? []} value={data.myVote?.longevity ?? null} disabled={vote.isPending} onVote={(v) => vote.mutate({ longevity: v })} />
            </div>
          ) : (
            <div className="mt-8 rounded-2xl border p-5 text-center" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="serif text-xl font-bold">Avalie este perfume</p>
              <p className="mt-1 text-sm" style={{ color: "var(--dim)" }}>Entre na sua conta para dar nota e votar em intensidade, projeção e duração.</p>
              <button type="button" onClick={onRequireLogin} className="mt-3 rounded-full px-5 font-semibold" style={{ background: "var(--accent)", color: "var(--on-accent)" }}>
                Entrar ou criar conta
              </button>
            </div>
          )}
        </div>
      )}

      {tab === "comentarios" && data && (
        <Comments
          perfume={p}
          data={data}
          token={token}
          user={user}
          onRequireLogin={onRequireLogin}
          onChanged={invalidate}
        />
      )}

      {tab === "lojas" && data && <Stores perfume={p} data={data} onChanged={onOffersChecked} />}
    </section>
  );
}

function NoteRow({ label, notes }: { label: string; notes: string[] }) {
  return (
    <div className="mt-3">
      <p className="text-sm font-semibold" style={{ color: "var(--dim)" }}>{label}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {notes.map((n) => (
          <span key={n} className="rounded-full px-3 py-1 text-sm" style={{ background: "var(--chip)" }}>{n}</span>
        ))}
      </div>
    </div>
  );
}

function PerfBar({ label, avg, count, labels }: { label: string; avg: number | null; count: number; labels: string[] }) {
  const word = avg == null ? null : labels[Math.min(5, Math.max(1, Math.round(avg))) - 1];
  return (
    <div className="rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
      <p className="text-sm font-semibold" style={{ color: "var(--dim)" }}>{label}</p>
      {avg == null ? (
        <p className="mt-2 text-sm" style={{ color: "var(--dim)" }}>Sem votos ainda.</p>
      ) : (
        <>
          <p className="serif mt-1 text-2xl font-bold">{word} <span className="text-base" style={{ color: "var(--dim)" }}>({avg.toFixed(1)}/5)</span></p>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full" style={{ background: "var(--chip)" }}>
            <div className="h-full rounded-full" style={{ width: `${(avg / 5) * 100}%`, background: "var(--accent)" }} />
          </div>
          <p className="mt-2 text-xs" style={{ color: "var(--dim)" }}>{count} {count === 1 ? "voto" : "votos"}</p>
        </>
      )}
    </div>
  );
}

function ScaleVote({
  label, labels, value, disabled, onVote,
}: {
  label: string; labels: string[]; value: number | null; disabled: boolean; onVote: (v: number) => void;
}) {
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold">{label}</p>
      <div className="mt-1 flex flex-wrap gap-2" role="group" aria-label={`Votar em ${label}`}>
        {labels.map((word, i) => {
          const v = i + 1;
          return (
            <button
              key={word}
              type="button"
              disabled={disabled}
              onClick={() => onVote(v)}
              aria-pressed={value === v}
              className="rounded-full px-3 text-sm font-semibold disabled:opacity-50"
              style={{
                background: value === v ? "var(--accent)" : "var(--chip)",
                color: value === v ? "var(--on-accent)" : "var(--text)",
              }}
            >
              {word}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Comments({
  perfume: p, data, token, user, onRequireLogin, onChanged,
}: {
  perfume: Perfume;
  data: Detail;
  token: string | null;
  user: User | null;
  onRequireLogin: () => void;
  onChanged: () => void;
}) {
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const add = useMutation({
    mutationFn: (text: string) => api.addComment({ token: token ?? "", perfumeId: p.id, body: text }),
    onSuccess: () => { setBody(""); setError(""); onChanged(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível publicar."),
  });
  const remove = useMutation({
    mutationFn: (commentId: number) => api.deleteComment({ token: token ?? "", commentId }),
    onSuccess: onChanged,
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível apagar."),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) { setError("Escreva um comentário antes de publicar."); return; }
    add.mutate(body.trim());
  }

  return (
    <div className="py-6">
      <h2 className="serif text-2xl font-bold">Comentários</h2>
      {user ? (
        <form onSubmit={submit} className="mt-4">
          <label htmlFor="comment-body" className="mb-1 block text-sm font-semibold">
            Comentar como {user.name}
          </label>
          <textarea
            id="comment-body"
            name="body" required maxLength={1000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            placeholder="Como é esse perfume na sua pele? Projeção, duração, ocasião…"
            className="w-full rounded-2xl border p-3"
            style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
          />
          {error && <p role="alert" className="mt-2 text-sm font-semibold" style={{ color: "var(--accent)" }}>{error}</p>}
          <button
            type="submit"
            disabled={add.isPending}
            className="mt-2 rounded-full px-5 font-semibold disabled:opacity-50"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
          >
            {add.isPending ? "Publicando…" : "Publicar comentário"}
          </button>
        </form>
      ) : (
        <div className="mt-4 rounded-2xl border p-5 text-center" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
          <p className="text-sm" style={{ color: "var(--dim)" }}>Entre na sua conta para comentar.</p>
          <button type="button" onClick={onRequireLogin} className="mt-3 rounded-full px-5 font-semibold" style={{ background: "var(--accent)", color: "var(--on-accent)" }}>
            Entrar ou criar conta
          </button>
        </div>
      )}

      {data.comments.length === 0 ? (
        <p className="mt-8 text-sm" style={{ color: "var(--dim)" }}>Nenhum comentário ainda. Seja o primeiro a contar como esse perfume se comporta.</p>
      ) : (
        <ul className="mt-6 space-y-3">
          {data.comments.map((c) => (
            <li key={c.id} className="rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
              <div className="flex items-baseline justify-between gap-2">
                <p className="font-semibold">{c.author}</p>
                <p className="text-xs" style={{ color: "var(--dim)" }}>{fmtDate(c.createdAt)}</p>
              </div>
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{c.body}</p>
              {user && c.authorId === user.id && (
                <button
                  type="button"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(c.id)}
                  className="mt-2 text-sm font-semibold disabled:opacity-50"
                  style={{ color: "var(--accent)" }}
                  aria-label="Apagar meu comentário"
                >
                  Apagar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stores({ perfume: p, data, onChanged }: { perfume: Perfume; data: Detail; onChanged: (result: CheckOffersResult) => void }) {
  const [error, setError] = useState("");
  const check = useMutation({
    mutationFn: () => api.checkOffers({ perfumeId: p.id }),
    onSuccess: (result) => { setError(""); onChanged(result); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível verificar as lojas agora."),
  });
  // O que a aba mostra: o resultado da verificação recém-feita mesclado
  // com os links de busca das lojas sem oferta. Não depende do refetch
  // do detalhe, que pode atrasar ou falhar e deixaria a tela no estado
  // anterior mesmo com ofertas já gravadas.
  const merged = check.data ? mergeCheckedOffers(data.offers, check.data) : null;
  const offers = merged ?? data.offers;
  const offersCheckedAt = merged && check.data ? check.data.checkedAt : data.offersCheckedAt;
  const offersVerified = merged ? true : data.offersVerified;
  // Verificação já rodou mas nenhuma oferta confiável foi extraída: os
  // cartões são links de busca e o texto precisa dizer isso, sem fingir
  // que nunca verificamos.
  const checkedWithoutOffers =
    offersVerified && !!offersCheckedAt && !offers.some((o) => o.verified);

  return (
    <div className="py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="serif text-2xl font-bold">Disponibilidade nas lojas</h2>
        <button
          type="button"
          disabled={check.isPending}
          onClick={() => check.mutate()}
          className="rounded-full px-4 font-semibold disabled:opacity-50"
          style={{ background: "var(--accent)", color: "var(--on-accent)" }}
        >
          {check.isPending ? "Verificando…" : "Verificar agora"}
        </button>
      </div>
      <p className="mt-1 text-sm" style={{ color: "var(--dim)" }}>
        Faixa de referência: {priceLabel(p)}.
        {offersVerified
          ? checkedWithoutOffers
            ? ` Buscamos nas lojas em ${fmtDate(offersCheckedAt!)} e não encontramos página de produto confiável para este perfume: os cartões abaixo são links de busca, sem preço conferido.`
            : offersCheckedAt
              ? ` Última verificação nas lojas: ${fmtDate(offersCheckedAt)}.`
              : " Ainda não verificamos as lojas para este perfume."
          : " A verificação automática de preços não está ativa nesta cópia do site: os cartões abaixo são links de busca nas lojas, sem preço conferido."}
      </p>
      {error && <p role="alert" className="mt-2 text-sm font-semibold" style={{ color: "var(--accent)" }}>{error}</p>}
      {check.data?.cached && (
        <p role="status" className="mt-2 text-sm" style={{ color: "var(--dim)" }}>
          Verificação recente reaproveitada (de {fmtDate(check.data.checkedAt)}).
        </p>
      )}
      {check.data && !check.data.verified && (
        <p role="status" className="mt-2 text-sm" style={{ color: "var(--dim)" }}>
          Não foi possível verificar as lojas agora: use os links de busca abaixo para conferir preço e disponibilidade.
        </p>
      )}
      {check.data?.verified && check.data.offers.length === 0 && (
        <p role="status" className="mt-2 text-sm" style={{ color: "var(--dim)" }}>
          Buscamos nas lojas agora e não encontramos página de produto confiável para este perfume: use os links de busca abaixo para conferir preço e disponibilidade.
        </p>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {STORES.map((store) => {
          const offer = offers.find((o) => o.store === store);
          return (
            <div key={store} className="rounded-2xl border p-4" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
              <p className="serif text-xl font-bold">{store}</p>
              {offer ? (
                <OfferLink perfume={p} offer={offer} />
              ) : (
                <p className="mt-2 text-sm" style={{ color: "var(--dim)" }}>
                  {offersVerified
                    ? offersCheckedAt
                      ? "Sem oferta encontrada na última verificação."
                      : "Toque em “Verificar agora” para procurar."
                    : "Busca não verificada nesta cópia do site."}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 rounded-2xl border p-4" style={{ background: "var(--surface2)", borderColor: "var(--border)" }}>
        <h3 className="serif text-xl font-bold">Onde comprar com segurança</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-relaxed">
          {storeGuidance(p).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function OfferLink({ perfume: p, offer }: { perfume: Perfume; offer: Offer }) {
  return (
    <div className="mt-2">
      {offer.price != null && <p className="text-xl font-bold">{brl(offer.price, true)}</p>}
      <p className="mt-1 line-clamp-2 text-sm" style={{ color: "var(--dim)" }}>{offer.title}</p>
      <a
        href={offer.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex min-h-10 items-center rounded-full px-4 font-semibold"
        style={{ background: "var(--accent)", color: "var(--on-accent)" }}
        aria-label={offer.verified ? `Ver oferta de ${p.name} no ${offer.store}` : `Buscar ${p.name} no ${offer.store} (link de busca, não verificado)`}
      >
        {offer.verified ? `Ver no ${offer.store}` : `Buscar no ${offer.store}`}
      </a>
      <p className="mt-2 text-xs" style={{ color: "var(--dim)" }}>
        {offer.verified ? `Conferido em ${fmtDate(offer.checkedAt)}` : "Link de busca — preço não verificado"}
      </p>
    </div>
  );
}

function Compare({
  ids, statsById, favoriteIds, onToggleFavorite, onRemove, onClear, onOpen, onBrowse,
}: {
  ids: string[];
  statsById: Map<string, Stats>;
  favoriteIds: Set<string>;
  onToggleFavorite: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onOpen: (id: string) => void;
  onBrowse: () => void;
}) {
  const items = ids.map((id) => PERFUMES.find((p) => p.id === id)).filter((p): p is Perfume => !!p);
  if (items.length === 0) {
    return (
      <section className="py-16 text-center">
        <h1 className="serif text-3xl font-bold">Comparar perfumes</h1>
        <p className="mx-auto mt-2 max-w-md text-sm" style={{ color: "var(--dim)" }}>
          Toque em “+ Comparar” nos perfumes do catálogo para vê-los lado a lado aqui (até 3).
        </p>
        <button type="button" onClick={onBrowse} className="mt-4 rounded-full px-5 font-semibold" style={{ background: "var(--accent)", color: "var(--on-accent)" }}>
          Ir ao catálogo
        </button>
      </section>
    );
  }
  const rows: { label: string; value: (p: Perfume) => string }[] = [
    { label: "Categoria", value: (p) => `${CATS[p.cat].sing} · ${p.gender}` },
    { label: "Família", value: (p) => p.family },
    { label: "Preço de referência", value: (p) => priceLabel(p) },
    { label: "Nota dos usuários", value: (p) => { const s = statsById.get(p.id); return s?.ratingAvg != null ? `${s.ratingAvg.toFixed(1)}/5 (${s.ratingCount})` : "Sem avaliações"; } },
    { label: "Intensidade", value: (p) => fmtAvg(statsById.get(p.id)?.intensityAvg) },
    { label: "Projeção", value: (p) => fmtAvg(statsById.get(p.id)?.projectionAvg) },
    { label: "Duração", value: (p) => fmtAvg(statsById.get(p.id)?.longevityAvg) },
    { label: "Acordes", value: (p) => p.accords.map((a) => a.name).join(", ") },
    { label: "Notas de topo", value: (p) => p.top.join(", ") },
    { label: "Notas de coração", value: (p) => p.heart.join(", ") },
    { label: "Notas de fundo", value: (p) => p.base.join(", ") },
  ];
  return (
    <section className="py-5">
      <div className="flex items-center gap-3">
        <h1 className="serif text-3xl font-bold">Comparar</h1>
        <button type="button" onClick={onClear} className="ml-auto rounded-full px-4 font-semibold" style={{ background: "var(--chip)" }}>
          Limpar
        </button>
      </div>
      <div className="mt-4 grid gap-3" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((p) => (
          <div key={p.id} className="overflow-hidden rounded-2xl border" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
            <button type="button" onClick={() => onOpen(p.id)} className="block w-full text-left" aria-label={`Ver ${p.brand} ${p.name}`}>
              <PerfumePhoto perfume={p} label={`Frasco de ${p.brand} ${p.name}`} className="aspect-square w-full" />
              <span className="block p-3">
                <span className="serif block text-xl font-bold leading-tight">{p.name}</span>
                <span className="block text-sm" style={{ color: "var(--dim)" }}>{p.brand} · {p.year}</span>
              </span>
            </button>
            <div className="flex items-center gap-2 px-3 pb-3">
              <FavoriteButton
                perfumeName={p.name}
                isFavorite={favoriteIds.has(p.id)}
                onToggle={() => onToggleFavorite(p.id)}
              />
              <button type="button" onClick={() => onRemove(p.id)} className="rounded-full px-3 text-sm font-semibold" style={{ background: "var(--chip)" }} aria-label={`Remover ${p.name} da comparação`}>
                Remover
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 overflow-hidden rounded-2xl border" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
        {rows.map((row, i) => (
          <div key={row.label} className="p-3" style={{ background: i % 2 ? "var(--surface2)" : "transparent" }}>
            <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--dim)" }}>{row.label}</p>
            <div className="mt-1 grid gap-3" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
              {items.map((p) => (
                <p key={p.id} className="text-sm leading-snug">{row.value(p)}</p>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function fmtAvg(v: number | null | undefined): string {
  return v == null ? "Sem votos" : `${v.toFixed(1)}/5`;
}

function Account({
  user, token, favoritesCount, onOpenFavorites, onSession, onLogout,
}: {
  user: User | null;
  token: string | null;
  favoritesCount: number;
  onOpenFavorites: () => void;
  onSession: (token: string) => void;
  onLogout: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const auth = useMutation({
    mutationFn: async () =>
      mode === "register"
        ? await api.register({ name: name.trim(), email: email.trim(), password })
        : await api.login({ email: email.trim(), password }),
    onSuccess: (res) => { setError(""); setPassword(""); onSession(res.token); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível entrar. Tente de novo."),
  });
  const logout = useMutation({
    mutationFn: () => api.logout({ token: token ?? "" }),
    onSuccess: onLogout,
    onError: onLogout,
  });

  if (user) {
    return (
      <section className="mx-auto max-w-md py-10 text-center">
        <p className="serif text-3xl font-bold">Olá, {user.name}</p>
        <p className="mt-1 text-sm" style={{ color: "var(--dim)" }}>{user.email}</p>
        <p className="mt-4 text-sm leading-relaxed" style={{ color: "var(--dim)" }}>
          Suas avaliações, votos de desempenho e comentários aparecem para todos os usuários do app.
          Seus favoritos ficam guardados na sua conta.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={onOpenFavorites}
            className="inline-flex items-center gap-2 rounded-full px-5 font-semibold"
            style={{ background: "var(--chip)", color: "var(--text)" }}
          >
            <HeartIcon filled={favoritesCount > 0} size={18} />
            {favoritesCount > 0 ? `Meus favoritos (${favoritesCount})` : "Meus favoritos"}
          </button>
          <button
            type="button"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            className="rounded-full px-6 font-semibold disabled:opacity-50"
            style={{ background: "var(--accent)", color: "var(--on-accent)" }}
          >
            Sair da conta
          </button>
        </div>
      </section>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === "register" && name.trim().length < 2) { setError("Informe seu nome."); return; }
    if (!email.trim()) { setError("Informe seu e-mail."); return; }
    if (password.length < 6) { setError("A senha precisa de pelo menos 6 caracteres."); return; }
    auth.mutate();
  }

  const inputStyle = { background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" } as const;

  return (
    <section className="mx-auto max-w-md py-8">
      <div className="mb-6 flex justify-center">
        <Logo iconSize={64} wordSize={42} sloganSize={11} />
      </div>
      <h1 className="serif text-center text-3xl font-bold">{mode === "login" ? "Entrar" : "Criar conta"}</h1>
      <p className="mt-1 text-center text-sm" style={{ color: "var(--dim)" }}>
        Para favoritar perfumes, avaliar, votar no desempenho e comentar.
      </p>
      <div className="mt-5 grid grid-cols-2 gap-1 rounded-full border p-1" style={{ borderColor: "var(--border)", background: "var(--surface)" }} role="group" aria-label="Entrar ou criar conta">
        {(["login", "register"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            onClick={() => { setMode(m); setError(""); }}
            className="rounded-full font-semibold"
            style={{
              background: mode === m ? "var(--accent)" : "transparent",
              color: mode === m ? "var(--on-accent)" : "var(--dim)",
            }}
          >
            {m === "login" ? "Entrar" : "Criar conta"}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="mt-5 space-y-4">
        {mode === "register" && (
          <div>
            <label htmlFor="auth-name" className="mb-1 block text-sm font-semibold">Nome</label>
            <input
              id="auth-name"
              name="name" required minLength={2} maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              placeholder="Como quer ser chamado"
              className="w-full rounded-2xl border px-4"
              style={inputStyle}
            />
          </div>
        )}
        <div>
          <label htmlFor="auth-email" className="mb-1 block text-sm font-semibold">E-mail</label>
          <input
            id="auth-email"
            name="email" required maxLength={120}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder="voce@email.com"
            className="w-full rounded-2xl border px-4"
            style={inputStyle}
          />
        </div>
        <div>
          <label htmlFor="auth-password" className="mb-1 block text-sm font-semibold">Senha</label>
          <input
            id="auth-password"
            name="password" required minLength={6} maxLength={100}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            placeholder={mode === "register" ? "Pelo menos 6 caracteres" : "Sua senha"}
            className="w-full rounded-2xl border px-4"
            style={inputStyle}
          />
        </div>
        {error && <p role="alert" className="text-sm font-semibold" style={{ color: "var(--accent)" }}>{error}</p>}
        <button
          type="submit"
          disabled={auth.isPending}
          className="w-full rounded-full font-semibold disabled:opacity-50"
          style={{ background: "var(--accent)", color: "var(--on-accent)", minHeight: "3rem" }}
        >
          {auth.isPending ? "Aguarde…" : mode === "login" ? "Entrar" : "Criar minha conta"}
        </button>
      </form>
    </section>
  );
}
