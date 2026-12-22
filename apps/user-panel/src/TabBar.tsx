/** Bottom navigation: each part of the page is one tap away instead of a long scroll. */
export function TabBar<T extends string>({
  tabs,
  tab,
  onTab,
}: {
  tabs: { id: T; icon: string; label: string; count?: number }[]
  tab: T
  onTab: (tab: T) => void
}) {
  return (
    <nav className="tab-bar" role="tablist" aria-label="เมนู">
      {tabs.map(({ id, icon, label, count }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-label={count ? `${label} ${count} เพลง` : label}
          className={tab === id ? 'is-on' : ''}
          onClick={() => {
            onTab(id)
            window.scrollTo(0, 0)
          }}
        >
          <span className="tab-icon" aria-hidden="true">{icon}</span>
          <span>{label}</span>
          {count ? <b className="tab-count">{count}</b> : null}
        </button>
      ))}
    </nav>
  )
}
