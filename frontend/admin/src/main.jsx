import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const sections = ['Dashboard', 'Users', 'Listeners', 'KYC verification', 'Active calls', 'Call history', 'Payments', 'Withdrawals', 'Reports & moderation', 'Reviews', 'Recordings', 'Commission', 'Platform settings'];
const presetColors = ['#2D6A63', '#1D4B45', '#355892', '#75479B', '#B34054', '#B2522E'];
const canSaveColor = (color) => /^#[0-9a-f]{6}$/i.test(color);
const statusText = (status) => status?.replaceAll('_', ' ') ?? '—';
const money = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(paise ?? 0) / 100);
const date = (value) => value ? new Date(value).toLocaleString('en-IN') : '—';
const apiOrigin = __SUKOON_API_URL__.replace(/\/$/, '');

async function api(path, token, method = 'GET', data) {
  const response = await fetch(`${apiOrigin}/admin/${path}`, {
    method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 204) return null;
  if (response.ok && response.headers.get('content-type')?.startsWith('text/csv')) return response.blob();
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status})`);
  return result;
}

function setAccent(color) {
  if (!canSaveColor(color)) return;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255);
  const linear = (channel) => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  const luminance = .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
  document.documentElement.style.setProperty('--brand', color);
  document.documentElement.style.setProperty('--on-brand', luminance > .179 ? '#000' : '#fff');
}

function Login({ authenticate }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try { authenticate((await api('login', null, 'POST', { email: form.get('email'), password: form.get('password') })).token); }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  return <main className="login"><form onSubmit={submit} className="panel"><Brand /><h1>Admin sign in</h1>
    <label>Email<input required type="email" name="email" autoComplete="username" /></label>
    <label>Password<input required type="password" name="password" autoComplete="current-password" /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
  </form></main>;
}

function Brand() {
  return <div className="brand"><span className="mark">S</span><div><strong>Sukoon Admin</strong><small>Operations console</small></div></div>;
}

function Table({ headers, rows, empty }) {
  return rows.length ? <div className="table-scroll"><table><thead><tr>{headers.map((value) => <th key={value}>{value}</th>)}</tr></thead>
    <tbody>{rows.map(({ id, cells }) => <tr key={id}>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody></table></div>
    : <p className="empty">{empty}</p>;
}

function Tag({ children, tone }) { return <span className={tone ? `tag tag-${tone}` : 'tag'}>{children}</span>; }

function Overview({ data, select, token }) {
  const cards = [['Total users', data.totalUsers, 'Users'], ['Total listeners', data.totalListeners, 'Listeners'],
    ['Listeners online', data.onlineListeners, 'Listeners'], ['Active calls', data.activeCalls, 'Active calls'], ['Pending KYC', data.pendingKyc, 'KYC verification'],
    ['Pending withdrawals', data.pendingWithdrawals, 'Withdrawals'],
    ['Today’s top-ups', money(data.todayTopupsPaise), 'Payments'], ['Open reports', data.openReports, 'Reports & moderation']];
  return <><div className="stats">{cards.map(([label, value, target]) => <button key={label} className="panel metric" onClick={() => select(target)}>
    <span>{label}</span><strong>{value ?? 0}</strong></button>)}</div><section className="panel"><h2>Recent activity</h2>
      <Table headers={['Account', 'Activity', 'Time']} rows={(data.activity ?? []).map((item, index) => ({ id: index,
        cells: [item.name ?? '—', item.action, date(item.createdAt)] }))} empty="No activity yet." /></section>
      <Analytics token={token} /></>;
}

const analyticsMetrics = {
  revenue: ['Revenue overview', 'Wallet deposits', true],
  calls: ['Calls overview', 'Completed calls', false],
  users: ['User growth', 'New seekers', false],
  listeners: ['Listener growth', 'New listeners', false],
  commission: ['Platform commission', 'Commission charged', true],
};

function Analytics({ token }) {
  const [metric, setMetric] = useState('revenue');
  const [range, setRange] = useState('7');
  const [points, setPoints] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [title, label, currency] = analyticsMetrics[metric];
  const format = (value) => currency ? money(value) : Number(value).toLocaleString('en-IN');
  useEffect(() => {
    let active = true;
    api('analytics?' + new URLSearchParams({ metric, range }), token)
      .then((data) => { if (active) setPoints(data.points); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token, metric, range, retry]);
  function load(change) {
    setPoints(null);
    setError('');
    change();
  }
  const max = Math.max(1, ...(points ?? []).map(({ value }) => Number(value)));
  return <section className="panel">
    <h2>Analytics</h2>
    <div className="toolbar">
      <label>Metric<select value={metric} onChange={(event) => load(() => setMetric(event.target.value))}>
        {Object.entries(analyticsMetrics).map(([key, [name]]) => <option value={key} key={key}>{name}</option>)}
      </select></label>
      <label>Date range<select value={range} onChange={(event) => load(() => setRange(event.target.value))}>
        {[7, 30, 90].map((days) => <option key={days} value={days}>Last {days} days</option>)}
      </select></label>
    </div>
    {error && <><p role="alert" className="error">{error}</p><button onClick={() => load(() => setRetry(retry + 1))}>Retry</button></>}
    {!points && !error && <p role="status">Loading analytics…</p>}
    {points && <>
      <h3>{label}</h3>
      <p>{format(points.reduce((total, point) => total + Number(point.value), 0))} in the last {range} days</p>
      <div className="analytics-chart" role="img" aria-label={title + ' by day'}>
        {points.map((point) => <span key={point.day} title={point.day + ' · ' + format(point.value)}
          style={{ height: (Number(point.value) / max * 100) + '%' }} />)}
      </div>
      <div className="analytics-dates" aria-hidden="true"><span>{points[0].day}</span><span>{points.at(-1).day}</span></div>
      <details><summary>View daily totals</summary>
        <Table headers={['Date', label]} rows={points.map((point) => ({ id: point.day, cells: [point.day, format(point.value)] }))}
          empty="No data in this range." />
      </details>
    </>}
  </section>;
}

function Directory({ role, token, refreshKey }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [minimumSpend, setMinimumSpend] = useState('');
  const [selected, setSelected] = useState(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const isUser = role === 'user';
  const validSpend = minimumSpend === '' || /^\d{1,13}$/.test(minimumSpend);
  const filterError = from && to && from > to ? 'Joined from must be on or before Joined to.'
    : !validSpend ? 'Enter minimum spend as a whole number of rupees.' : '';
  const filters = new URLSearchParams({ role, search: query, status, from, to });
  if (isUser && minimumSpend && validSpend) filters.set('minSpendPaise', minimumSpend + '00');
  const searchParams = filters.toString();
  useEffect(() => {
    if (selected) return;
    let active = true;
    setError('');
    setExportError('');
    setData(null);
    if (filterError) return;
    api('directory?' + searchParams + '&page=' + page, token)
      .then((result) => { if (active) setData(result); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [searchParams, filterError, page, token, refreshKey, retry, selected]);
  async function exportDirectory() {
    setExporting(true);
    setExportError('');
    try {
      const file = await api('directory?' + searchParams + '&format=csv', token);
      const url = URL.createObjectURL(file);
      const download = document.createElement('a');
      download.href = url;
      download.download = 'sukoon-' + (isUser ? 'users' : 'listeners') + '.csv';
      download.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(error.message);
    } finally {
      setExporting(false);
    }
  }
  const updateFilter = (setter) => (event) => {
    setter(event.target.value);
    setPage(1);
  };
  if (selected) return <AccountDetails key={selected} id={selected} role={role} token={token}
    back={() => setSelected(null)} />;
  return <section className="panel"><div className="toolbar directory-filters">
    <label>Search<input placeholder="Name, email or phone" maxLength={100} value={query} onChange={updateFilter(setQuery)} /></label>
    <label>Status<select value={status} onChange={updateFilter(setStatus)}><option value="">All statuses</option>
      {['active', 'inactive', 'suspended', 'blocked'].map((value) => <option key={value} value={value}>{statusText(value)}</option>)}</select></label>
    <label>Joined from<input type="date" value={from} onChange={updateFilter(setFrom)} /></label>
    <label>Joined to<input type="date" value={to} onChange={updateFilter(setTo)} /></label>
    {isUser && <label>Minimum spend (₹)<input inputMode="numeric" maxLength={13} value={minimumSpend} onChange={updateFilter(setMinimumSpend)} /></label>}
    <button onClick={exportDirectory} disabled={!data || !!filterError || exporting}>{exporting ? 'Exporting…' : 'Export CSV'}</button>
    </div>
    {(filterError || exportError || error) && <p className="error" role="alert">{filterError || exportError || error}</p>}
    {error && <button onClick={() => setRetry(retry + 1)}>Retry</button>}
    {!data && !error && !filterError && <p role="status">Loading accounts…</p>}
    {data && !filterError && <><Table headers={['Name', 'Email', 'Phone', 'Status', isUser ? 'Wallet balance' : 'Rate', 'Calls', ...(isUser ? ['Total spent'] : []), 'Joined', 'Action']}
      rows={data.accounts.map((item) => ({ id: item.id, cells: [item.fullName ?? '—', item.email, item.phone, <Tag>{statusText(item.status)}</Tag>,
        isUser ? money(item.balancePaise) : `${money(item.pricePaise)}/min`, item.totalCalls, ...(isUser ? [money(item.totalSpentPaise)] : []), date(item.createdAt),
        <button onClick={() => setSelected(item.id)} aria-label={'View ' + item.fullName}>View</button>] }))} empty="No accounts match these filters." />
      <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button></div></>}
  </section>;
}

const accountTabs = {
  wallet: ['Wallet', ['Transaction', 'Amount', 'Date'], (row) => [row.kind === 'admin_credit' ? 'Admin credit' : statusText(row.kind), money(row.amountPaise), date(row.createdAt)]],
  calls: ['Call history', ['Seeker', 'Listener', 'Status', 'Seconds', 'Charge', 'Date'], (row) => [row.seeker, row.listener, statusText(row.status), row.durationSeconds, money(row.grossPaise), date(row.createdAt)]],
  reports: ['Reports', ['Reported by', 'Account reported', 'Reason', 'Status', 'Date'], (row) => [row.reporter, row.target, statusText(row.reason), statusText(row.status), date(row.createdAt)]],
  reviews: ['Reviews', ['Seeker', 'Listener', 'Rating', 'Review', 'Status', 'Date'], (row) => [row.seeker, row.listener, row.rating, <div className="review-copy">{row.reviewText}</div>, row.visible ? 'Visible' : 'Hidden', date(row.createdAt)]],
  bank: ['Bank details', ['Account ending', 'Status', 'Submitted'], (row) => ['•••• ' + row.lastFour, statusText(row.status), date(row.createdAt)]],
  commission: ['Commission', ['Scope', 'Rate', 'Changed by', 'Effective from'], (row) => [row.scope, row.rateBps / 100 + '%', row.changedBy ?? 'System', date(row.createdAt)]],
  earnings: ['Earnings', ['Withdrawal', 'Status', 'Date'], (row) => [money(row.amountPaise), statusText(row.status), date(row.createdAt)]],
};

function AccountDetails({ id, role, token, back }) {
  const listener = role === 'listener';
  const path = (listener ? 'listeners/' : 'users/') + id;
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState('profile');
  const [detail, setDetail] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [tabError, setTabError] = useState('');
  const [retry, setRetry] = useState(0);
  const [action, setAction] = useState(null);
  const [creditOpen, setCreditOpen] = useState(false);
  const [creditNotice, setCreditNotice] = useState('');
  useEffect(() => {
    let current = true;
    api(path, token).then((result) => { if (current) { setProfile(result); setProfileError(''); } })
      .catch((err) => { if (current) setProfileError(err.message); });
    return () => { current = false; };
  }, [path, token, retry]);
  useEffect(() => {
    if (!accountTabs[tab]) return;
    let current = true;
    setTabError('');
    api(path + '/' + tab, token).then((result) => { if (current) setDetail(result); })
      .catch((err) => { if (current) setTabError(err.message); });
    return () => { current = false; };
  }, [path, tab, token, retry]);
  function select(next) {
    if (tab === next) return;
    setTab(next);
    setDetail(null);
    setTabError('');
  }
  async function changeStatus(reason) {
    const result = await api(path + '/status', token, 'PATCH', { status: action, expectedStatus: profile.status, reason });
    setProfile({ ...profile, status: result.status, online: result.status === 'active' && profile.online });
    setAction(null);
  }
  const labels = { active: 'Activate', blocked: 'Block', suspended: 'Suspend' };
  const tabs = listener ? ['profile', 'kyc', 'bank', 'commission', 'calls', 'earnings', 'reports', 'reviews']
    : ['profile', 'wallet', 'calls', 'reports', 'reviews'];
  return <section className="panel">
    <div className="toolbar"><button onClick={back}>Back to {listener ? 'listeners' : 'users'}</button>
      {profile && <><h2>{profile.fullName}</h2><Tag>{statusText(profile.status)}</Tag></>}</div>
    {profileError && <p className="error" role="alert">{profileError}</p>}
    {!profile && !profileError && <p role="status">Loading account…</p>}
    {profile && <>
      <div className="toolbar">
        {profile.status === 'active' && <button onClick={() => setAction('suspended')}>Suspend</button>}
        {profile.status !== 'blocked' && <button onClick={() => setAction('blocked')}>Block</button>}
        {profile.status !== 'active' && <button disabled={listener && !profile.verified}
          title={listener && !profile.verified ? 'Complete KYC review first' : undefined} onClick={() => setAction('active')}>Activate</button>}
      </div>
      {action && <ModerationForm key={action} title={labels[action] + ' ' + profile.fullName + '?'}
        detail={action === 'active' ? 'The account holder can sign in again.' : action === 'blocked'
          ? 'This ends active calls and signs out the account. Access stays blocked until an admin restores it.'
          : 'This ends active calls and signs out the account until an admin reactivates it.'}
        maxLength={500} cancel={() => setAction(null)} submit={changeStatus} />}
      <div className="toolbar" role="group" aria-label="Account details">
        {tabs.map((key) => <button key={key} aria-pressed={tab === key} onClick={() => select(key)}>
          {key === 'profile' ? 'Profile' : key === 'kyc' ? 'KYC' : key === 'reviews' && listener ? 'Ratings' : accountTabs[key][0]}
        </button>)}
      </div>
      {tab === 'profile' && <dl className="decision-details">
        <dt>Email</dt><dd>{profile.email}</dd><dt>Phone</dt><dd>{profile.phone}</dd>
        <dt>Joined</dt><dd>{date(profile.createdAt)}</dd>
        {listener && <><dt>About</dt><dd>{profile.about}</dd><dt>Languages</dt><dd>{profile.languages?.join(', ')}</dd>
          <dt>Topics</dt><dd>{profile.topics?.join(', ')}</dd><dt>Rate per minute</dt><dd>{money(profile.pricePaise)}</dd></>}
      </dl>}
      {tab === 'kyc' && <Verification token={token} listenerId={id} onChanged={() => setRetry((value) => value + 1)} />}
      {tab === 'wallet' && <>
        <div className="toolbar">
          <h3>Balance {money(profile.balancePaise)}</h3>
          {profile.canCreditWallet && profile.status === 'active' && profile.balancePaise != null &&
            <button className="primary" disabled={creditOpen} onClick={() => { setCreditNotice(''); setCreditOpen(true); }}>Add money</button>}
        </div>
        {creditNotice && <p role="status">{creditNotice}</p>}
        {creditOpen && <WalletCreditForm fullName={profile.fullName} cancel={() => setCreditOpen(false)}
          submit={async (credit) => {
            const result = await api(path + '/wallet/credits', token, 'POST', credit);
            setProfile((current) => ({ ...current, balancePaise: result.balancePaise }));
            setCreditOpen(false);
            setCreditNotice(`${money(result.amountPaise)} added to the wallet.`);
            setRetry((value) => value + 1);
          }} />}
      </>}
      {tabError && <p className="error" role="alert">{tabError}</p>}
      {accountTabs[tab] && !detail && !tabError && <p role="status">Loading {accountTabs[tab][0].toLowerCase()}…</p>}
      {accountTabs[tab] && detail && <>
        {tab === 'earnings' && <h3>Available earnings {money(detail.balance.availablePaise)}</h3>}
        <Table headers={accountTabs[tab][1]} rows={detail.rows.map((row, index) => ({ id: row.id ?? index, cells: accountTabs[tab][2](row) }))}
          empty="No records yet." />
      </>}
    </>}
  </section>;
}

function WalletCreditForm({ fullName, cancel, submit }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [credit, setCredit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.trim());
  const amountPaise = input ? Number(input[1] + (input[2] ?? '').padEnd(2, '0')) : 0;
  const valid = Number.isSafeInteger(amountPaise) && amountPaise > 0 && reason.trim().length > 0;

  async function confirm(event) {
    event.preventDefault();
    if (busy) return;
    if (!credit) {
      if (valid) setCredit({ requestId: crypto.randomUUID(), amountPaise, reason: reason.trim() });
      return;
    }
    setBusy(true);
    setError('');
    try {
      await submit(credit);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <form className="moderation-form panel" onSubmit={confirm}>
    <h3>{credit ? 'Confirm wallet credit' : 'Add money to wallet'}</h3>
    {credit ? <>
      <p>Add {money(credit.amountPaise)} to {fullName}’s wallet.</p>
      <p>Reason: {credit.reason}</p>
    </> : <>
      <label>Amount (₹)<input value={amount} inputMode="decimal" maxLength={17} required
        onChange={(event) => setAmount(event.target.value)} placeholder="0.00" /></label>
      <label>Reason<textarea value={reason} required maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="toolbar">
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      {credit && !error && <button type="button" disabled={busy} onClick={() => setCredit(null)}>Edit</button>}
      <button type="submit" className="primary" disabled={busy || (!credit && !valid)}>
        {busy ? 'Adding…' : error ? 'Retry credit' : credit ? 'Confirm and add' : 'Review credit'}
      </button>
    </div>
  </form>;
}

function Appearance({ current, save }) {
  const [color, setColor] = useState(current);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const valid = canSaveColor(color);
  const changed = valid && color.toUpperCase() !== current;
  async function submit(event) {
    event.preventDefault();
    if (!changed) return;
    setBusy(true);
    setMessage('');
    setError('');
    try { await save(color.toUpperCase()); setMessage('Application colour saved.'); }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  return <section className="panel appearance"><h2>Application colour</h2><p>Controls the accent used across the seeker and listener app.</p>
    <form onSubmit={submit}><div className="colour-fields">
      <label>Colour picker<input type="color" value={valid ? color : current} onChange={(event) => setColor(event.target.value.toUpperCase())} /></label>
      <label>Hex value<input autoComplete="off" maxLength={7} pattern="#[0-9a-fA-F]{6}" value={color} onChange={(event) => setColor(event.target.value)} /></label></div>
      <div className="swatches" aria-label="Preset colours">{presetColors.map((preset) => <button type="button" aria-label={`Use ${preset}`} aria-pressed={color.toUpperCase() === preset} key={preset}
        style={{ background: preset }} onClick={() => setColor(preset)} />)}</div>
      <div className="sample" style={{ '--sample': valid ? color : current }}><span /><div><strong>Preview</strong><small>Buttons, selected tabs, and highlights</small></div></div>
      <div className="toolbar"><button className="primary" disabled={!changed || busy}>{busy ? 'Saving…' : 'Save colour'}</button>
        <button type="button" onClick={() => setColor(presetColors[0])}>Use default</button></div>
      {message && <p role="status">{message}</p>}{error && <p className="error" role="alert">{error}</p>}
    </form></section>;
}

function Verification({ token, listenerId, onChanged }) {
  const [status, setStatus] = useState('under_review');
  const [page, setPage] = useState(1);
  const [queue, setQueue] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState(null);
  const [busy, setBusy] = useState(false);
  async function refresh() { setQueue(await api(`kyc?status=${status}&page=${page}`, token)); }
  useEffect(() => {
    let current = true;
    setQueue(null);
    setError('');
    const path = listenerId ? 'kyc/' + listenerId : `kyc?status=${status}&page=${page}`;
    api(path, token).then((data) => {
      if (current) (listenerId ? setDetail : setQueue)(data);
    }).catch((error) => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [status, page, token, listenerId]);
  async function open(id) { setError(''); try { setDetail(await api(`kyc/${id}`, token)); } catch (error) { setError(error.message); } }
  async function preview(uploadId) {
    setError('');
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    try {
      const { previewUrl } = await api(`kyc/${detail.listenerId}/documents/${uploadId}/preview`, token);
      if (tab) tab.location.href = previewUrl;
      else setError('Allow popups to preview this document.');
    } catch (error) { tab?.close(); setError(error.message); }
  }
  async function decide(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api(`kyc/${detail.listenerId}`, token, 'PATCH', { ...decision, reason });
      setDecision(null);
      await open(detail.listenerId);
      if (listenerId) onChanged();
      else await refresh();
    }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  if (detail) return <section className="panel"><div className="toolbar">{!listenerId && <button onClick={() => { setDetail(null); setDecision(null); }}>Back to queue</button>}<h2>{listenerId ? 'Verification' : detail.listenerName}</h2><Tag>{statusText(detail.accountStatus)}</Tag></div>
    {error && <p className="error" role="alert">{error}</p>}
    {['documents', 'bank'].map((group) => { const item = detail[group]; return <div className="review-group" key={group}>
      <h3>{group === 'documents' ? 'Identity documents' : 'Bank details'}</h3><Tag>{statusText(item?.status ?? 'not_submitted')}</Tag>
      {item?.reason && <p>{item.reason}</p>}
      {item?.accountLastFour && <p>{item.accountHolder} · Account ending {item.accountLastFour} · {item.ifsc}</p>}
      <div className="toolbar">{item?.governmentUploadId && <button onClick={() => preview(item.governmentUploadId)}>Preview government ID</button>}
        {item?.taxUploadId && <button onClick={() => preview(item.taxUploadId)}>Preview PAN</button>}
        {item?.status === 'under_review' && <button className="primary" onClick={() => { setReason(''); setDecision({ group, status: 'verified', expectedStatus: item.status }); }}>Approve</button>}
        {['under_review', 'verified'].includes(item?.status) && <button onClick={() => { setReason(''); setDecision({ group, status: 'rejected', expectedStatus: item.status }); }}>Reject</button>}</div></div>; })}
    {decision && <form className="review-group" onSubmit={decide}><h3>{decision.status === 'verified' ? 'Confirm approval' : 'Confirm rejection'}</h3>
      {decision.status === 'rejected' && <label>Reason<textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
      <div className="toolbar"><button className="primary" disabled={busy}>Confirm</button><button type="button" onClick={() => setDecision(null)}>Cancel</button></div></form>}
  </section>;
  if (listenerId) return error ? <p className="error" role="alert">{error}</p> : <p role="status">Loading verification…</p>;
  return <section className="panel"><div className="toolbar"><select aria-label="Verification status" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}>
    <option value="under_review">Under review</option><option value="verified">Verified</option><option value="rejected">Rejected</option></select>
    <button onClick={() => refresh().catch((error) => setError(error.message))}>Refresh</button></div>
    {error && <p className="error" role="alert">{error}</p>}{!queue && !error && <p role="status">Loading verification records…</p>}
    {queue && <><Table headers={['Listener', 'Group', 'Submitted', 'Status', 'Action']}
      rows={queue.records.map((record) => ({ id: `${record.listenerId}-${record.group}`, cells: [record.listenerName, statusText(record.group), date(record.submittedAt),
        <Tag>{statusText(record.status)}</Tag>, <button onClick={() => open(record.listenerId)}>Review</button>] }))} empty="No verification records in this view." />
      <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page}</span><button disabled={!queue.hasMore} onClick={() => setPage(page + 1)}>Next</button></div></>}
  </section>;
}

const reportReasons = { harassment: 'Harassment', abuse: 'Abuse', inappropriate: 'Sexual or inappropriate content', fraud: 'Fraud', impersonation: 'Impersonation', unsafe: 'Unsafe behaviour', other: 'Other' };
const actionLabel = { investigate: 'Investigate', warn: 'Send warning', suspend: 'Suspend account', block: 'Block account', resolve: 'Mark resolved' };

function ModerationForm({ title, detail, required = true, challenge, maxLength = 2000, cancel, submit }) {
  const [note, setNote] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm(event) {
    event.preventDefault();
    if (challenge && phrase !== challenge) return;
    setError('');
    setBusy(true);
    try { await submit(note.trim()); } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  return <form className="panel moderation-form" onSubmit={confirm}><h3>{title}</h3>{detail && <p>{detail}</p>}
    {required && <label>Reason<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={maxLength} required /></label>}
    {challenge && <label>Type {challenge} to confirm<input autoComplete="off" value={phrase} onChange={(event) => setPhrase(event.target.value)} required /></label>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="toolbar"><button className="primary" disabled={busy || (required && !note.trim()) || (challenge && phrase !== challenge)}>Confirm</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button></div>
  </form>;
}

function Calls({ active, token, refreshKey }) {
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    const timer = setTimeout(() => {
      const queryString = new URLSearchParams({ view: active ? 'active' : 'history', q: query, status, page });
      api('calls?' + queryString, token).then((result) => { if (current) setData(result); })
        .catch((failure) => { if (current) setError(failure.message); });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [active, token, query, status, page, refreshKey, reload]);
  async function forceEnd(note) {
    await api(`calls/${selected.id}/force-end`, token, 'POST', { note, confirmation: 'END' });
    setSelected(null);
    setReload(reload + 1);
  }
  return <section className="panel">
    <div className="toolbar">
      <label>Search<input placeholder="Participant or call ID" value={query} maxLength={100}
        onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
      {!active && <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All statuses</option>
        {['completed', 'declined', 'missed', 'cancelled', 'failed'].map((value) =>
          <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
      </select></label>}
    </div>
    {selected && <ModerationForm key={selected.id} title="Force end call?" challenge="END"
      detail={`The call between ${selected.seeker} and ${selected.listener} will end immediately. This action is logged.`}
      cancel={() => setSelected(null)} submit={forceEnd} />}
    {error ? <div role="alert"><p className="error">{error}</p><button onClick={() => setReload(reload + 1)}>Retry</button></div>
      : !data ? <p role="status">Loading calls…</p> : <>
        <Table headers={active
          ? ['Seeker', 'Listener', 'Status', 'Duration', 'Rate', 'Started', 'Action']
          : ['Seeker', 'Listener', 'Status', 'Duration', 'Gross', 'Commission', 'Listener earning', 'Started']}
          rows={data.calls.map((item) => ({ id: item.id, cells: [
            item.seeker, item.listener, <Tag>{statusText(item.status)}</Tag>, `${item.durationSeconds}s`,
            ...(active ? [`${money(item.ratePaise)}/min`, date(item.startedAt), <button onClick={() => setSelected(item)}>Force end</button>]
              : [money(item.grossPaise), money(item.commissionPaise), money(item.listenerPaise), date(item.startedAt)]),
          ] }))} empty="No calls match these filters." />
        <div className="toolbar" aria-label="Call pages">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page}</span>
          <button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </>}
  </section>;
}

function useModerationList(resource, token, refreshKey) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setLoadError('');
    const timer = setTimeout(() => {
      api(resource + '?' + new URLSearchParams({ q: query, status, page }), token)
        .then((result) => { if (current) setData(result); })
        .catch((failure) => { if (current) setLoadError(failure.message); });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [resource, token, query, status, page, refreshKey, reload]);
  return { data, loadError, query, status, page, setPage,
    search: (value) => { setQuery(value); setPage(1); },
    filter: (value) => { setStatus(value); setPage(1); },
    refresh: () => setReload((value) => value + 1) };
}

function ModerationResults({ list, emptyLabel, children }) {
  if (list.loadError) return <div role="alert"><p className="error">{list.loadError}</p><button onClick={list.refresh}>Retry</button></div>;
  if (!list.data) return <p role="status">Loading {emptyLabel}…</p>;
  return <>{children}<div className="toolbar" aria-label={`${emptyLabel} pages`}>
    <button disabled={list.page === 1} onClick={() => list.setPage(list.page - 1)}>Previous</button>
    <span>Page {list.page}</span>
    <button disabled={!list.data.hasMore} onClick={() => list.setPage(list.page + 1)}>Next</button>
  </div></>;
}

function Reports({ token, refreshKey }) {
  const list = useModerationList('reports', token, refreshKey);
  const [report, setReport] = useState(null);
  const [action, setAction] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  async function open(id) {
    setPending(true);
    setError('');
    try { setReport((await api(`reports/${id}`, token)).report); }
    catch (error) { setError(error.message); }
    finally { setPending(false); }
  }
  async function complete(note) {
    await api(`reports/${report.id}`, token, 'PATCH', { action, note });
    setAction('');
    await open(report.id);
    list.refresh();
  }
  if (report) return <section className="panel"><div className="toolbar"><button onClick={() => { setReport(null); setAction(''); setError(''); }}>Back to reports</button>
    <h2>Report details</h2><Tag>{statusText(report.status)}</Tag>{report.priority && <Tag>High priority</Tag>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    <dl className="decision-details"><dt>Reporter</dt><dd>{report.reporter}</dd><dt>Reported account</dt><dd>{report.reported}</dd>
      <dt>Account status</dt><dd>{statusText(report.accountStatus)}</dd><dt>Reason</dt><dd>{reportReasons[report.reason]}</dd>
      <dt>Related call</dt><dd>{report.callId}</dd><dt>Description</dt><dd>{report.description || 'No description provided.'}</dd>
      {report.resolutionNote && <><dt>Resolution note</dt><dd>{report.resolutionNote}</dd></>}
    </dl>
    {report.recordingAvailable && <ReportAudio key={report.id} reportId={report.id} token={token} />}
    {report.status !== 'resolved' && <div className="toolbar">
      {Object.entries(actionLabel).map(([key, label]) => <button key={key} disabled={pending || (key === 'investigate' && report.status === 'investigating') ||
        (key === 'suspend' && ['suspended', 'blocked'].includes(report.accountStatus)) || (key === 'block' && report.accountStatus === 'blocked')} onClick={() => setAction(key)}>{label}</button>)}
    </div>}
    {action && <ModerationForm key={action} title={`${actionLabel[action]}?`} required={action !== 'investigate'}
      detail={action === 'block' || action === 'suspend' ? 'The account will be signed out and any active calls will end.' : undefined}
      cancel={() => setAction('')} submit={complete} />}
  </section>;
  return <>{list.data && <div className="stats">{[['Open reports', 'openReports'], ['High priority', 'highPriority'], ['Resolved this month', 'resolvedThisMonth'], ['Suspended accounts', 'suspendedAccounts']]
    .map(([label, key]) => <div className="panel metric" key={key}><span>{label}</span><strong>{list.data.summary[key]}</strong></div>)}</div>}
    <section className="panel"><div className="toolbar">
    <input aria-label="Search reports" placeholder="Participant or report ID" value={list.query} maxLength={100}
      onChange={(event) => list.search(event.target.value)} />
    <select aria-label="Report status" value={list.status} onChange={(event) => list.filter(event.target.value)}>
      <option value="">All reports</option><option value="priority">High priority</option><option value="open">Open</option><option value="investigating">Investigating</option><option value="resolved">Resolved</option>
    </select></div>{error && <p className="error" role="alert">{error}</p>}
      <ModerationResults list={list} emptyLabel="reports">
      <Table headers={['Reporter', 'Reported account', 'Reason', 'Date', 'Status', 'Action']}
        rows={list.data?.reports.map((item) => ({ id: item.id, cells: [item.reporter, item.reported, reportReasons[item.reason], date(item.createdAt),
          <><Tag>{statusText(item.status)}</Tag>{item.priority && <Tag>High priority</Tag>}</>,
          <button disabled={pending} onClick={() => open(item.id)}>{item.status === 'resolved' ? 'View' : 'Review'}</button>] }))} empty="No reports match these filters." />
      </ModerationResults>
    </section></>;
}

function Reviews({ token, refreshKey }) {
  const list = useModerationList('reviews', token, refreshKey);
  const [selected, setSelected] = useState(null);
  async function save(note) {
    await api(`reviews/${selected.id}`, token, 'PATCH', { visible: !selected.visible, note });
    setSelected(null);
    list.refresh();
  }
  return <section className="panel"><div className="toolbar">
    <input aria-label="Search reviews" placeholder="Search reviews" value={list.query} maxLength={100} onChange={(event) => list.search(event.target.value)} />
    <select aria-label="Review visibility" value={list.status} onChange={(event) => list.filter(event.target.value)}>
      <option value="">All reviews</option><option value="visible">Visible</option><option value="hidden">Hidden</option>
    </select>
    </div>
    {selected && <ModerationForm key={selected.id} title={selected.visible ? 'Hide review?' : 'Restore review?'}
      detail={selected.visible ? 'This review will leave public profiles and rating averages.' : 'This review will return to public profiles and rating averages.'}
      cancel={() => setSelected(null)} submit={save} />}
    <ModerationResults list={list} emptyLabel="reviews">
    <Table headers={['Seeker', 'Listener', 'Rating', 'Review', 'Date', 'Status', 'Action']}
      rows={list.data?.reviews.map((item) => ({ id: item.id, cells: [item.seeker, item.listener, `${item.rating} ★`, <div className="review-copy">{item.text || '—'}</div>, date(item.createdAt),
        <Tag>{item.visible ? 'Visible' : 'Hidden'}</Tag>, <button onClick={() => setSelected(item)}>{item.visible ? 'Hide' : 'Restore'}</button>] }))} empty="No reviews match this search." />
    </ModerationResults>
  </section>;
}

function ReportAudio({ reportId, token }) {
  const [audio, setAudio] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = React.useRef(null);
  const audioUrl = React.useRef(null);
  useEffect(() => () => {
    controller.current?.abort();
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
  }, []);
  async function load() {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(apiOrigin + '/admin/reports/' + reportId + '/recording', {
        headers: { Authorization: 'Bearer ' + token }, signal: abort.signal, cache: 'no-store',
      });
      if (!response.ok) throw new Error('The recording could not be opened.');
      const media = await response.blob();
      if (abort.signal.aborted) return;
      audioUrl.current = URL.createObjectURL(media);
      setAudio(audioUrl.current);
    } catch (err) {
      if (!abort.signal.aborted) setError(err.message);
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return <div className="toolbar">
    {audio ? <audio controls src={audio} aria-label="Reported call recording" />
      : <button disabled={busy} onClick={load}>{busy ? 'Loading recording…' : 'Review call recording'}</button>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}

function Recordings({ token, refreshKey }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    api('recordings?' + new URLSearchParams({ search: query, status, page }), token)
      .then((result) => { if (current) setData(result); })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [token, refreshKey, query, status, page, revision]);
  return <section className="panel">
    <p>Super Admins can access recordings with consent from both participants.</p>
    {selection && (selection.tracks ? <ConversationPlayback key={selection.callId} {...selection} token={token} close={() => setSelection(null)} />
      : <RecordingTrack key={selection.path} {...selection} token={token} close={() => setSelection(null)} />)}
    {deleting && <ModerationForm title="Delete this recording?" detail="Both audio tracks will be permanently removed from active storage."
      maxLength={500} cancel={() => setDeleting(null)} submit={async (reason) => {
        await api('recordings/' + deleting, token, 'DELETE', { reason });
        setSelection(null);
        setDeleting(null);
        setRevision((value) => value + 1);
      }} />}
    <div className="toolbar">
      <input aria-label="Search recordings" placeholder="Call ID or participant" maxLength={100}
        value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />
      <select value={status} aria-label="Recording status" onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        {['all', 'available', 'expired', 'deleted'].map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading recordings…</p>}
    {data && <>
      <Table headers={['Call ID', 'Seeker', 'Listener', 'Seconds', 'Recorded', 'Expiry', 'Status', 'Actions']}
        rows={data.recordings.map((item) => ({ id: item.callId, cells: [item.callId, item.seeker, item.listener,
          item.durationSeconds, date(item.createdAt), date(item.expiresAt), <Tag>{item.status}</Tag>,
          data.canManage && item.tracks.length > 0 && <div className="toolbar">
            {item.tracks.length === 2 && <button onClick={() => setSelection(item)}>Play both tracks</button>}
            {item.tracks.map((track) => <button key={track.speaker} onClick={() => setSelection({
              path: 'recordings/' + item.callId + '/' + track.speaker,
              title: track.speaker === 'seeker' ? 'Seeker audio' : 'Listener audio',
              filename: 'sukoon-' + item.callId + '-' + track.speaker + (track.contentType === 'audio/mp4' ? '.m4a' : '.webm'),
            })}>{track.speaker === 'seeker' ? 'Seeker audio' : 'Listener audio'}</button>)}
            <button onClick={() => setDeleting(item.callId)}>Delete</button>
          </div>] }))}
        empty="No recordings match these filters." />
      <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button></div>
    </>}
  </section>;
}

function ConversationPlayback({ callId, tracks, token, close }) {
  const audio = React.useRef(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const pending = React.useRef(null);
  useEffect(() => () => {
    pending.current?.abort();
    void audio.current?.close();
  }, []);
  async function play() {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const context = audio.current ??= new AudioContext();
      await context.resume();
      const decoded = await Promise.all(tracks.map(async ({ speaker, startOffsetMs }) => {
        const r = await fetch(apiOrigin + '/admin/recordings/' + callId + '/' + speaker + '/play',
          { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal });
        if (!r.ok) throw new Error('A recording track could not be opened.');
        return { buffer: await context.decodeAudioData(await r.arrayBuffer()), offset: (startOffsetMs ?? 0) / 1000 };
      }));
      if (controller.signal.aborted) return;
      let remaining = decoded.length;
      const start = context.currentTime + 0.1;
      const first = Math.min(...decoded.map(({ offset }) => offset));
      for (const { buffer, offset } of decoded) {
        const source = context.createBufferSource();
        const gain = context.createGain();
        gain.gain.value = 0.5;
        source.buffer = buffer;
        source.connect(gain).connect(context.destination);
        source.onended = () => { if (--remaining === 0 && !controller.signal.aborted) setPlaying(false); };
        source.start(start + offset - first);
      }
      setPlaying(true);
    } catch (error) {
      if (!controller.signal.aborted) setError(error.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="panel">
    <h3>Conversation audio</h3>
    {tracks.some((track) => track.startOffsetMs == null) && <p>Older audio without timing data starts together.</p>}
    <div className="toolbar">
      <button disabled={busy || playing} onClick={play}>{busy ? 'Loading audio…' : playing ? 'Playing' : 'Play conversation'}</button>
      <button onClick={close}>{playing ? 'Stop playback' : 'Close'}</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}

function RecordingTrack({ path, title, filename, token, close }) {
  const [player, setPlayer] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = React.useRef(null);
  const objectUrl = React.useRef(null);
  useEffect(() => () => {
    active.current?.abort();
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);
  async function transfer(action) {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(apiOrigin + '/admin/' + path + '/' + action, {
        headers: { Authorization: 'Bearer ' + token }, signal: controller.signal, cache: 'no-store',
      });
      if (!response.ok) throw new Error('The audio could not be opened.');
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (action === 'play') {
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = url;
        setPlayer(url);
      } else {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (err) { if (!controller.signal.aborted) setError(err.message); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  return <div className="panel">
    <h3>{title}</h3>
    {player && <audio controls controlsList="nodownload" src={player} aria-label={title} />}
    <div className="toolbar">
      <button disabled={busy || !!player} onClick={() => transfer('play')}>Play</button>
      <button disabled={busy} onClick={() => transfer('download')}>Download</button>
      <button onClick={close}>Close</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}

function Withdrawals({ token, refreshKey }) {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    const query = new URLSearchParams({ search, status, page });
    api('withdrawals?' + query, token).then((result) => { if (current) setData(result); })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [token, search, status, page, reload, refreshKey]);

  async function save(event, kind) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (kind === 'policy') {
        await api('withdrawal-policy', token, 'PATCH', {
          minimumPaise: Math.round(Number(form.get('minimum')) * 100),
          feeBps: Math.round(Number(form.get('fee')) * 100),
        });
        setNotice('Withdrawal settings saved.');
      } else {
        await api('withdrawals/' + selected.item.id + '/' + selected.action, token, 'POST', { detail: form.get('detail') });
        setSelected(null);
        setNotice('Withdrawal updated.');
      }
      setReload((previous) => previous + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const labels = { approve: 'Approve', reject: 'Reject', complete: 'Mark processed' };
  return <section className="panel">
    <div className="toolbar">
      <input aria-label="Search withdrawals" placeholder="Search by listener or request ID" value={search}
        onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      <select aria-label="Withdrawal status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        {['all', 'pending', 'processing', 'completed', 'rejected'].map((value) => <option key={value} value={value}>{value === 'completed' ? 'Processed' : value}</option>)}
      </select>
    </div>
    {selected && <form className="panel moderation-form" key={selected.item.id + selected.action} onSubmit={(event) => save(event, 'decision')}>
      <h3>{labels[selected.action]} withdrawal</h3>
      <p>{selected.item.listenerName} · {money(selected.item.netPaise)} · bank account ending {selected.item.bankLastFour}</p>
      {selected.action === 'approve' && <p>Approval reserves the request for manual bank transfer. Record the bank reference after the transfer clears.</p>}
      {selected.action === 'reject' && <label>Rejection reason<textarea name="detail" required maxLength={500} /></label>}
      {selected.action === 'complete' && <label>Bank transfer reference<input name="detail" autoComplete="off" required pattern={String.raw`[A-Za-z0-9\-]{6,80}`} title="Enter 6 to 80 letters, numbers or hyphens" /></label>}
      <div className="toolbar"><button className="primary" disabled={busy}>{labels[selected.action]}</button>
        <button type="button" disabled={busy} onClick={() => setSelected(null)}>Cancel</button></div>
    </form>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {!data && !error && <p role="status">Loading withdrawals…</p>}
    {data && <>
      <Table headers={['Listener', 'Requested', 'Platform fee', 'Net', 'Bank', 'Requested at', 'Status', 'Actions']}
        rows={data.withdrawals.map((item) => ({ id: item.id, cells: [
          item.listenerName, money(item.amountPaise), money(item.feePaise), money(item.netPaise),
          '•••• ' + item.bankLastFour, date(item.createdAt),
          <><Tag>{item.status === 'completed' ? 'Processed' : statusText(item.status)}</Tag>
            <small>{item.bankReference || item.rejectionReason}</small></>,
          <div className="toolbar">{(item.status === 'pending' ? ['approve', 'reject'] : item.status === 'processing' ? ['complete'] : [])
            .map((action) => <button key={action} disabled={busy} onClick={() => setSelected({ item, action })}>{labels[action]}</button>)}</div>,
        ] }))} empty="No withdrawals match these filters." />
      <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button></div>
      <details><summary>Withdrawal settings</summary>
        <form className="moderation-form" onSubmit={(event) => save(event, 'policy')}>
          <label>Minimum withdrawal (₹)<input name="minimum" type="number" min="500" max="21474836.47" step=".01" defaultValue={data.minimumPaise / 100} required /></label>
          <label>Platform fee (%)<input name="fee" type="number" min="0" max="99.99" step=".01" defaultValue={data.feeBps / 100} required /></label>
          <button className="primary" disabled={busy}>Save settings</button>
        </form>
      </details>
    </>}
  </section>;
}

function Commission({ token, refreshKey }) {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [rate, setRate] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    api('commission?' + new URLSearchParams({ search, page }), token)
      .then((result) => { if (current) setData(result); })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [token, search, page, reload, refreshKey]);

  function edit(listener) {
    setSelected(listener ?? { id: null, fullName: 'Global default' });
    setRate(String((listener?.overrideBps ?? data.commissionRateBps) / 100));
    setError('');
  }

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('commission', token, 'PATCH', { rateBps: Math.round(Number(rate) * 100), listenerId: selected.id });
      setSelected(null);
      setReload((previous) => previous + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <section className="panel">
    <p>Commission changes apply to new calls only. Calls already started keep their original rate.</p>
    {selected && <form className="panel moderation-form" onSubmit={save}>
      <h3>Edit commission for {selected.fullName}</h3>
      <label>Commission (%)<input type="number" min="0" max="100" step=".01" required value={rate} onChange={(event) => setRate(event.target.value)} /></label>
      <div className="toolbar"><button className="primary" disabled={busy}>Confirm change</button>
        <button type="button" disabled={busy} onClick={() => setSelected(null)}>Cancel</button></div>
    </form>}
    {error && <p role="alert" className="error">{error}</p>}
    {!data && !error && <p role="status">Loading commission…</p>}
    <div className="toolbar"><input aria-label="Search listeners" placeholder="Search listeners" value={search}
      onChange={(event) => { setSearch(event.target.value); setPage(1); }} /></div>
    {data && <>
      <h2>Global default commission</h2>
      <div className="toolbar"><strong>{data.commissionRateBps / 100}%</strong>
        <button disabled={busy} onClick={() => edit(null)}>Edit default</button></div>
      <h2>Listener-specific commission</h2>
      <Table headers={['Listener', 'Commission', 'Effective since', 'Actions']} rows={data.listeners.map((item) => ({
        id: item.id, cells: [item.fullName,
          item.overrideBps == null ? (data.commissionRateBps / 100) + '% (default)' : (item.overrideBps / 100) + '%',
          date(item.effectiveFrom), <button disabled={busy} onClick={() => edit(item)}>Edit</button>],
      }))} empty="No listeners match this search." />
      <div className="toolbar"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page}</span><button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button></div>
      <h2>Commission history</h2>
      <Table headers={['Scope', 'Rate', 'Effective from', 'Changed by']} rows={data.history.map((item) => ({
        id: item.id, cells: [item.listenerName ?? 'Global default', (item.rateBps / 100) + '%', date(item.effectiveFrom), item.changedBy ?? 'Initial rule'],
      }))} empty="No commission changes yet." />
    </>}
  </section>;
}

function CallBilling({ token }) {
  const [data, setData] = useState(null);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    api('call-billing', token).then((result) => { if (current) setData(result); })
      .catch((err) => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [token, attempt]);
  function review(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending({
      defaultPriceRupees: Number(form.get('price')),
      intervalSeconds: Number(form.get('interval')),
      warningSeconds: Number(form.get('warning')),
      minimumBalancePaise: Math.round(Number(form.get('minimum')) * 100),
    });
    setError('');
    setNotice('');
  }
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      setData(await api('call-billing', token, 'PATCH', pending));
      setPending(null);
      setNotice('Call billing settings saved.');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="panel appearance"><h2>Call billing</h2>
    <p>These settings apply to new calls. Each call keeps its original billing interval and wallet thresholds.</p>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!data && (error ? <button onClick={() => { setError(''); setAttempt(attempt + 1); }}>Retry</button> : <p role="status">Loading call billing…</p>)}
    {data && <form className="moderation-form" onSubmit={review}>
      <label>Suggested signup price per minute (₹)<input name="price" type="number" min="5" max={data.priceCeiling}
        defaultValue={Math.min(data.defaultPriceRupees, data.priceCeiling)} required disabled={!!pending} /></label>
      <label>Minimum wallet balance to start a call (₹)<input name="minimum" type="number" min="0" max="21474836.47"
        step=".01" defaultValue={data.minimumBalancePaise / 100} required disabled={!!pending} /></label>
      <label>Billing interval<select name="interval" defaultValue={data.intervalSeconds} disabled={!!pending}>
        <option value={60}>Per minute</option><option value={30}>Per 30 seconds</option>
      </select></label>
      <label>Low balance warning (seconds remaining)<input name="warning" type="number" min="0" max="3600"
        defaultValue={data.warningSeconds} required disabled={!!pending} /></label>
      <div className="toolbar"><button className="primary" disabled={!!pending}>Review changes</button></div>
    </form>}
    {pending && <div className="panel moderation-form">
      <h3>Save billing settings?</h3>
      <p>{money(pending.defaultPriceRupees * 100)} suggested price per minute · {money(pending.minimumBalancePaise)} minimum wallet balance · {pending.intervalSeconds}-second intervals · warning at {pending.warningSeconds} seconds.</p>
      <div className="toolbar"><button className="primary" disabled={busy} onClick={confirm}>Save changes</button>
        <button disabled={busy} onClick={() => setPending(null)}>Cancel</button></div>
    </div>}
  </section>;
}

function SafetyGuidelines({ token }) {
  const [body, setBody] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api('guidelines', token).then((data) => { if (active) setBody(data.body); })
      .catch((err) => { if (active) setError(err.message); });
    return () => { active = false; };
  }, [token, retry]);
  async function publish() {
    setBusy(true);
    setError('');
    try {
      const result = await api('guidelines', token, 'PATCH', { body });
      setBody(result.body);
      setNotice('Guidelines published.');
      setConfirming(false);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="panel appearance"><h2>Safety &amp; community guidelines</h2>
    {error && <p role="alert" className="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {body === null ? (error ? <button onClick={() => { setError(''); setRetry(retry + 1); }}>Retry</button> : <p role="status">Loading guidelines…</p>)
      : <form className="moderation-form" onSubmit={(event) => { event.preventDefault(); setNotice(''); setConfirming(true); }}>
        <label>Guidelines<textarea rows={14} value={body} minLength={20} maxLength={12000} required disabled={confirming}
          onChange={(event) => setBody(event.target.value)} /></label>
        <p>Use ## for headings and - for bullets.</p>
        {confirming ? <>
          <p>Publish these guidelines to both seeker and listener profiles?</p>
          <div className="toolbar"><button type="button" className="primary" disabled={busy} onClick={publish}>Publish guidelines</button>
            <button type="button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button></div>
        </> : <div className="toolbar"><button className="primary">Review changes</button></div>}
      </form>}
  </section>;
}

function Payments({ token, refreshKey }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    setData(null);
    setError('');
    const timer = setTimeout(() => {
      api('payments?' + new URLSearchParams({ q: query, status, page }), token)
        .then((result) => { if (current) setData(result); })
        .catch((failure) => { if (current) setError(failure.message); });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [query, status, page, token, reload, refreshKey]);
  return <>
    {data && <div className="stats">{[
      ['Total captured', money(data.summary.capturedPaise)],
      ['Successful payments', data.summary.capturedCount],
      ['Pending payments', data.summary.pendingCount],
      ['Reconciled refunds', money(data.summary.refundedPaise)],
    ].map(([label, value]) => <article className="panel metric" key={label}><p>{label}</p><strong>{value}</strong></article>)}</div>}
    <section className="panel payments-panel">
      <div className="toolbar">
        <label>Search<input placeholder="Transaction ID or user" value={query} maxLength={100}
          onChange={(event) => { setQuery(event.target.value); setPage(1); }} /></label>
        <label>Status<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="">All payments</option><option value="credited">Credited</option>
          <option value="pending">Pending</option><option value="refunded">Refunded</option>
        </select></label>
      </div>
      {notice && <p role="status">{notice}</p>}
      {error ? <div role="alert"><p className="error">{error}</p><button onClick={() => setReload(reload + 1)}>Retry</button></div>
        : !data ? <p role="status">Loading payments…</p> : <>
          <Table headers={['Transaction ID', 'User', 'Amount', 'Payment method', 'Status', 'Date', 'Actions']}
            rows={data.payments.map((item) => ({ id: item.id, cells: [
              item.paymentReference ?? item.id, item.fullName, money(item.amountPaise), item.method,
              <Tag tone={item.status}>{item.status}</Tag>, date(item.createdAt),
              data.canReconcile && item.status === 'credited'
                ? <button onClick={() => { setSelected(item); setNotice(''); }}>Reconcile refund</button>
                : item.refundReference ?? '—',
            ] }))} empty="No payments match these filters." />
          <div className="toolbar" aria-label="Payment pages">
            <button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {page}</span>
            <button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </>}
    </section>
    {selected && <RefundForm item={selected} token={token} close={() => setSelected(null)}
      onSaved={() => { setSelected(null); setNotice('Verified refund reconciled. The wallet and audit log have been updated.'); setReload(reload + 1); }} />}
  </>;
}

function RefundForm({ item, token, close, onSaved }) {
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function reconcile(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`payments/${item.id}/reconcile-refund`, token, 'POST', { reference: reference.trim(), reason: reason.trim() });
      onSaved();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <form className="panel payments-panel" onSubmit={reconcile}>
    <h2>Reconcile refund</h2>
    <p>{item.fullName} · {money(item.amountPaise)} · {item.paymentReference}</p>
    <p>Use a processed full refund from Razorpay. Confirmation verifies the provider reference and deducts the amount from the wallet.</p>
    <label>Razorpay refund reference<input value={reference} autoFocus required maxLength={55}
      placeholder="rfnd_…" onChange={(event) => setReference(event.target.value)} /></label>
    <label>Reason<textarea value={reason} required maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="toolbar">
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
      <button type="submit" className="primary" disabled={busy || !/^rfnd_[a-z0-9]{1,50}$/i.test(reference.trim()) || !reason.trim()}>
        {busy ? 'Verifying…' : 'Verify and reconcile'}
      </button>
    </div>
  </form>;
}

function PlatformSettings({ token, appearance, saveAppearance }) {
  const [tab, setTab] = useState('general');
  return <>
    <div className="toolbar" aria-label="Platform settings categories">
      <button aria-pressed={tab === 'general'} onClick={() => setTab('general')}>General</button>
      <button aria-pressed={tab === 'billing'} onClick={() => setTab('billing')}>Call billing</button>
      <button aria-pressed={tab === 'safety'} onClick={() => setTab('safety')}>Safety</button>
    </div>
    {tab === 'general' && <Appearance current={appearance} save={saveAppearance} />}
    {tab === 'billing' && <CallBilling token={token} />}
    {tab === 'safety' && <SafetyGuidelines token={token} />}
  </>;
}

function App() {
  const [token, setToken] = useState(null);
  const [section, setSection] = useState('Dashboard');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const callSection = section === 'Active calls' || section === 'Call history';
  const resource = { Dashboard: 'overview', 'Platform settings': 'appearance' }[section];
  useEffect(() => { if (!token) return; api('appearance', token).then(({ accentColor }) => { setAccent(accentColor); }).catch(() => {}); }, [token]);
  useEffect(() => {
    let current = true;
    setData(null); setError('');
    if (token && resource) api(resource, token).then((result) => { if (current) setData(result); }).catch((error) => { if (current) setError(error.message); });
    return () => { current = false; };
  }, [token, resource, reload]);
  function select(next) { if (next !== section) setData(null); setSection(next); }
  async function logout() {
    try { await api('logout', token, 'POST'); }
    finally { setToken(null); setSection('Dashboard'); }
  }
  if (!token) return <Login authenticate={setToken} />;
  const body = section === 'KYC verification' ? <Verification token={token} /> : error ? <div className="panel" role="alert"><p className="error">{error}</p><button onClick={() => setReload(reload + 1)}>Retry</button></div>
    : resource && !data ? <section className="panel" role="status">Loading…</section>
    : section === 'Dashboard' ? <Overview data={data} select={select} token={token} />
    : section === 'Users' || section === 'Listeners' ? <Directory key={section} token={token}
      refreshKey={reload} role={section === 'Users' ? 'user' : 'listener'} />
    : callSection ? <Calls key={section} active={section === 'Active calls'} token={token} refreshKey={reload} />
    : section === 'Withdrawals' ? <Withdrawals token={token} refreshKey={reload} />
    : section === 'Payments' ? <Payments token={token} refreshKey={reload} />
    : section === 'Commission' ? <Commission token={token} refreshKey={reload} />
    : section === 'Recordings' ? <Recordings token={token} refreshKey={reload} />
    : section === 'Reports & moderation' ? <Reports token={token} refreshKey={reload} />
    : section === 'Reviews' ? <Reviews token={token} refreshKey={reload} />
    : section === 'Platform settings' ? <PlatformSettings token={token} appearance={data.accentColor} saveAppearance={async (accentColor) => {
      const next = await api('appearance', token, 'PATCH', { accentColor }); setData(next); setAccent(next.accentColor);
    }} /> : <section className="panel"><p>{section} is unavailable in this build.</p></section>;
  return <div className="admin-shell"><aside><Brand /><nav aria-label="Admin sections">{sections.map((name) => <button key={name}
    aria-current={section === name ? 'page' : undefined} onClick={() => select(name)}>{name}</button>)}</nav><button className="logout" onClick={() => logout().catch(() => {})}>Log out</button></aside>
    <main><header><h1>{section}</h1>{section !== 'KYC verification' && <button onClick={() => setReload(reload + 1)}>Refresh</button>}</header><div className="content" key={section}>{body}</div></main></div>;
}

createRoot(document.getElementById('root')).render(<App />);
