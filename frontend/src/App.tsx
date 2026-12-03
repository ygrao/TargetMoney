import { useState } from 'react'
import { Activity, ArrowDownLeft, ArrowUpRight, Bell, BriefcaseBusiness, CalendarDays, ChevronDown, CircleHelp, CreditCard, LayoutDashboard, Menu, Plus, Search, Settings, Target, Wallet, X } from 'lucide-react'

const navigation = [
  ['Dashboard', LayoutDashboard], ['Accounts', Wallet], ['Income', ArrowDownLeft],
  ['Expenses', ArrowUpRight], ['Loans & repayments', CreditCard], ['Tasks & work', BriefcaseBusiness],
  ['Budgets & targets', Target], ['Reports', Activity],
] as const

export default function App() {
  const [page, setPage] = useState('Dashboard')
  const [menuOpen, setMenuOpen] = useState(false)
  return <div className="app-shell">
    <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
      <div className="brand"><span className="brand-mark"><Wallet size={19}/></span>Target<span>Money</span><button className="mobile-close" onClick={() => setMenuOpen(false)}><X size={18}/></button></div>
      <div className="eyebrow">WORKSPACE</div>
      <button className="workspace"><b>P</b><span><strong>Personal</strong><small>Personal workspace</small></span><ChevronDown size={15}/></button>
      <nav>{navigation.map(([label, Icon]) => <button key={label} className={page === label ? 'active' : ''} onClick={() => {setPage(label);setMenuOpen(false)}}><Icon size={18}/>{label}</button>)}</nav>
      <div className="sidebar-bottom"><button><Settings size={17}/>Settings</button><button><CircleHelp size={17}/>Help & support</button><div className="plan"><i/><span><strong>Free plan</strong><small>Upgrade when you're ready</small></span></div><div className="profile"><b>U</b><span><strong>Your account</strong><small>Signed-in user</small></span></div></div>
    </aside>
    {menuOpen && <button className="scrim" aria-label="Close menu" onClick={() => setMenuOpen(false)}/>}
    <main><header><button className="mobile-menu" onClick={() => setMenuOpen(true)}><Menu/></button><div className="breadcrumb">Workspace <span>/</span> <b>{page}</b></div><div className="header-actions"><button aria-label="Search"><Search/></button><button aria-label="Notifications"><Bell/></button><b>U</b></div></header>
      <div className="page-content">
        <section className="page-heading"><div><small>YOUR MONEY, IN ONE PLACE</small><h1>{page}</h1><p>A clearer view of what you earn, spend and have coming up.</p></div><div className="heading-actions"><button className="secondary"><CalendarDays size={15}/>This month <ChevronDown size={14}/></button><button className="primary"><Plus size={16}/>Add transaction</button></div></section>
        <section className="setup-note"><Activity size={19}/><div><strong>Your workspace is ready to set up</strong><p>This is the first dashboard preview. Account setup and transaction entry are the next development steps.</p></div></section>
        <section className="summary-grid">
          {[
            ['Available balance','—','Add accounts to get started',Wallet,'blue'],
            ['Income this month','—','Received income appears here',ArrowDownLeft,'green'],
            ['Expenses this month','—','Paid expenses appear here',ArrowUpRight,'orange'],
            ['Upcoming commitments','—','Payments and receipts due soon',CalendarDays,'purple'],
          ].map(([label,value,detail,Icon,tint]) => <article className="summary-card" key={String(label)}><div className="summary-label">{String(label)}<span className={`icon-tint ${tint}`}><Icon size={17}/></span></div><strong>{String(value)}</strong><small>{String(detail)}</small></article>)}
        </section>
        <section className="dashboard-grid"><article className="panel"><div className="panel-heading"><div><h2>Cash flow</h2><p>Your income and expenses over time</p></div><button>View report →</button></div><div className="empty-chart"><Activity size={26}/><strong>No cash-flow data yet</strong><small>Add income and expenses to see your cash flow.</small></div></article>
          <article className="panel"><div className="panel-heading"><div><h2>Earnings target</h2><p>Track progress towards your goal</p></div><Target size={19}/></div><div className="empty-target"><span><Target size={25}/></span><strong>Set your first target</strong><small>Choose a daily or weekly earnings goal.</small><button className="secondary">Create target</button></div></article></section>
        <section className="dashboard-grid lower"><article className="panel"><div className="panel-heading"><div><h2>Upcoming commitments</h2><p>Payments and receipts due soon</p></div><button>See all →</button></div><div className="empty-row">Nothing scheduled yet</div></article><article className="panel"><div className="panel-heading"><div><h2>Recent activity</h2><p>Your latest transactions</p></div><button>See all →</button></div><div className="empty-row">Your transactions will appear here</div></article></section>
        <footer>TargetMoney <span>·</span> Build a better picture of your money.</footer>
      </div>
    </main>
  </div>
}
