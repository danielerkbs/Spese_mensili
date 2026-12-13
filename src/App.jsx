import { useState, useEffect, useMemo, useRef } from "react";

/* =====================================================================
   SPESE MENSILI
   Tutti gli importi sono salvati in CENTESIMI (numeri interi).
   Dati salvati sul telefono (localStorage), nessun server.
   ===================================================================== */

const KEY = "spese-mensili-v1";
const FREE_CATS = ["Cibo", "Casa", "Trasporti", "Svago", "Salute", "Altro"];

/* ---------- utilità ---------- */
const pad = (n) => String(n).padStart(2, "0");
const dateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthOf = (ds) => ds.slice(0, 7);
const ym = (mk) => mk.split("-").map(Number);
const daysIn = (mk) => {
  const [y, m] = ym(mk);
  return new Date(y, m, 0).getDate();
};
const prevMonth = (mk) => {
  let [y, m] = ym(mk);
  m -= 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${pad(m)}`;
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const monthLabel = (mk) => {
  const [y, m] = ym(mk);
  return cap(new Date(y, m - 1, 1).toLocaleDateString("it-IT", { month: "long", year: "numeric" }));
};
const dayLabel = (ds) => {
  const [y, m, d] = ds.split("-").map(Number);
  return cap(new Date(y, m - 1, d).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" }));
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nf = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const fmt = (c) => nf.format((c || 0) / 100);
const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
const pctOf = (a, b) => (b > 0 ? Math.min(100, Math.max(0, (a / b) * 100)) : a > 0 ? 100 : 0);
const norm = (s) => String(s || "").trim().toLowerCase();
const amountToText = (c) => (c / 100).toFixed(2).replace(".", ",");

/* accetta "12,50"  "12.50"  "1.250,00"  "1.250" -> centesimi (o null) */
function parseAmount(s) {
  let t = String(s || "").replace(/\s|€/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const n = parseFloat(t);
  if (!isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

/* ---------- dati: validazione, caricamento ---------- */
const isInt = (n) => Number.isInteger(n);
const okMonth = (s) => typeof s === "string" && /^\d{4}-\d{2}$/.test(s);
const okDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const EMPTY = { incomes: [], fixed: [], expenses: [] };

function sanitize(d) {
  if (!d || typeof d !== "object") return null;
  const incomes = (Array.isArray(d.incomes) ? d.incomes : [])
    .filter((i) => i && okMonth(i.month) && isInt(i.amount) && i.amount >= 0)
    .map((i) => ({
      id: typeof i.id === "string" ? i.id : uid(),
      month: i.month,
      label: String(i.label || "Entrata"),
      amount: i.amount,
    }));
  const fixed = (Array.isArray(d.fixed) ? d.fixed : [])
    .filter((f) => f && okMonth(f.month) && isInt(f.budget) && f.budget >= 0 && typeof f.id === "string")
    .map((f) => ({ id: f.id, month: f.month, name: String(f.name || "Costo fisso"), budget: f.budget }));
  const expenses = (Array.isArray(d.expenses) ? d.expenses : [])
    .filter(
      (e) =>
        e &&
        okDate(e.date) &&
        isInt(e.amount) &&
        e.amount >= 0 &&
        e.cat &&
        (e.cat.type === "free" || (e.cat.type === "fixed" && typeof e.cat.id === "string"))
    )
    .map((e) => ({
      id: typeof e.id === "string" ? e.id : uid(),
      desc: String(e.desc || "Spesa"),
      amount: e.amount,
      date: e.date,
      cat: e.cat.type === "fixed" ? { type: "fixed", id: e.cat.id } : { type: "free", label: String(e.cat.label || "Altro") },
    }));
  return { incomes, fixed, expenses };
}

function loadData() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    return sanitize(JSON.parse(raw)) || EMPTY;
  } catch (e) {
    try {
      if (raw) localStorage.setItem(KEY + "-backup-illeggibile", raw);
    } catch (e2) {}
    return EMPTY;
  }
}

/* ---------- calcoli ---------- */
function compute(data, mk, today) {
  const curMk = monthOf(today);
  const days = daysIn(mk);
  const isCurrent = mk === curMk;
  const isPast = mk < curMk;
  const dayNow = isCurrent ? Number(today.slice(8, 10)) : isPast ? days : 0;

  const incomes = data.incomes.filter((i) => i.month === mk);
  const fixed = data.fixed.filter((f) => f.month === mk);
  // le spese con data futura non entrano nei conti finché la data non arriva
  const exps = data.expenses.filter((e) => monthOf(e.date) === mk && e.date <= today);

  const spentOn = (list, f) =>
    sum(list.filter((e) => e.cat.type === "fixed" && e.cat.id === f.id), (e) => e.amount);
  const overOf = (list) => sum(fixed, (f) => Math.max(0, spentOn(list, f) - f.budget));
  const freeOf = (list) => sum(list.filter((e) => e.cat.type === "free"), (e) => e.amount);

  const entrate = sum(incomes, (i) => i.amount);
  const budgetFissi = sum(fixed, (f) => f.budget);
  const budgetLibero = entrate - budgetFissi;

  const fixedRows = fixed.map((f) => {
    const speso = spentOn(exps, f);
    const resta = f.budget - speso;
    const soglia = Math.round(f.budget * 0.2);
    let state = "ok";
    if (speso > f.budget) state = "over";
    else if (f.budget > 0 && resta === 0) state = "done";
    else if (f.budget > 0 && resta <= soglia) state = "warn";
    return { ...f, speso, resta, soglia, state };
  });

  const liberi = freeOf(exps);
  const sforamenti = overOf(exps);
  const speso = liberi + sforamenti; // speso che pesa sul budget libero
  const resta = budgetLibero - speso;
  const spesoTotale = liberi + sum(fixedRows, (r) => r.speso);
  const mediaIniziale = days > 0 ? Math.round(budgetLibero / days) : 0;
  const atteso = days > 0 ? Math.round((budgetLibero * dayNow) / days) : 0;
  const scostamento = atteso - speso; // positivo = sotto la media

  const out = {
    mk, days, isCurrent, isPast, dayNow, entrate, budgetFissi, budgetLibero,
    fixedRows, liberi, sforamenti, speso, resta, spesoTotale, mediaIniziale,
    atteso, scostamento, noIncome: entrate === 0,
  };

  if (isCurrent) {
    const before = exps.filter((e) => e.date < today);
    const spesoIeri = freeOf(before) + overOf(before);
    const oggiSpeso = speso - spesoIeri;
    const giorniRimasti = days - dayNow + 1; // oggi compreso
    const restaIeri = budgetLibero - spesoIeri;
    const limite = Math.max(0, Math.round(restaIeri / giorniRimasti));
    out.oggiSpeso = oggiSpeso;
    out.giorniRimasti = giorniRimasti;
    out.limite = limite;
    out.disponibile = limite - oggiSpeso;
    out.domani = giorniRimasti > 1 ? Math.max(0, Math.round(resta / (giorniRimasti - 1))) : null;
  }
  return out;
}

/* ---------- componenti piccoli ---------- */
function Track({ used, total, marker }) {
  const pct = pctOf(used, total);
  return (
    <div>
      <div className="track" role="img" aria-label={`Budget usato al ${Math.round(pct)} per cento`}>
        <div className="fill" style={{ width: pct + "%" }} />
        {marker != null && <div className="mark" style={{ left: marker + "%" }} />}
      </div>
      <div className="track-cap">
        <span>Usato {Math.round(pct)}%</span>
        {marker != null && <span>Previsto oggi {Math.round(marker)}%</span>}
      </div>
    </div>
  );
}

function Sheet({ title, onClose, children }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="x" onClick={onClose} aria-label="Chiudi">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function alertText(r) {
  if (r.state === "warn") return `Attenzione: per ${r.name} restano solo ${fmt(r.resta)} su ${fmt(r.budget)}`;
  if (r.state === "done") return `Budget esaurito: ${r.name} (${fmt(r.budget)})`;
  return `Budget superato: ${r.name} di ${fmt(r.speso - r.budget)}`;
}

/* ---------- schede (form) ---------- */
function ExpenseSheet({ item, data, defaultDate, onSave, onDelete, onClose }) {
  const [desc, setDesc] = useState(item ? item.desc : "");
  const [amt, setAmt] = useState(item ? amountToText(item.amount) : "");
  const [date, setDate] = useState(item ? item.date : defaultDate);
  const [cat, setCat] = useState(
    item ? (item.cat.type === "fixed" ? "fixed:" + item.cat.id : "free:" + item.cat.label) : "free:Cibo"
  );
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  const fixedList = data.fixed.filter((f) => f.month === monthOf(okDate(date) ? date : defaultDate));
  const catOk = cat.startsWith("free:") || fixedList.some((f) => "fixed:" + f.id === cat);
  const catVal = catOk ? cat : "free:Altro";
  const extraFree = catVal.startsWith("free:") && !FREE_CATS.includes(catVal.slice(5)) ? catVal.slice(5) : null;

  const submit = (e) => {
    e.preventDefault();
    const a = parseAmount(amt);
    if (!desc.trim()) return setErr("Scrivi una descrizione.");
    if (!a) return setErr("Inserisci un importo maggiore di zero.");
    if (!okDate(date)) return setErr("Scegli una data.");
    const c =
      catVal.startsWith("fixed:") ? { type: "fixed", id: catVal.slice(6) } : { type: "free", label: catVal.slice(5) };
    onSave({ id: item ? item.id : uid(), desc: desc.trim(), amount: a, date, cat: c });
  };

  return (
    <Sheet title={item ? "Modifica spesa" : "Nuova spesa"} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Descrizione</span>
          <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Es. spesa al supermercato" autoComplete="off" />
        </label>
        <label className="field">
          <span>Importo in euro</span>
          <input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" placeholder="0,00" autoComplete="off" />
        </label>
        <label className="field">
          <span>Data</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>Categoria</span>
          <select value={catVal} onChange={(e) => setCat(e.target.value)}>
            <optgroup label="Spese libere">
              {FREE_CATS.map((c) => (
                <option key={c} value={"free:" + c}>
                  {c}
                </option>
              ))}
              {extraFree && <option value={"free:" + extraFree}>{extraFree}</option>}
            </optgroup>
            {fixedList.length > 0 && (
              <optgroup label="Costi fissi">
                {fixedList.map((f) => (
                  <option key={f.id} value={"fixed:" + f.id}>
                    {f.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button type="submit" className="btn primary">
            Salva spesa
          </button>
          {item && !confirmDel && (
            <button type="button" className="btn ghost danger" onClick={() => setConfirmDel(true)}>
              Elimina
            </button>
          )}
          {item && confirmDel && (
            <button type="button" className="btn danger-solid" onClick={() => onDelete(item.id)}>
              Conferma eliminazione
            </button>
          )}
        </div>
      </form>
    </Sheet>
  );
}

function FixedSheet({ item, month, data, onSave, onDelete, onClose }) {
  const [name, setName] = useState(item ? item.name : "");
  const [bud, setBud] = useState(item ? amountToText(item.budget) : "");
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  const prev = data.fixed.filter((f) => f.month === prevMonth(month));
  const present = data.fixed.filter((f) => f.month === month).map((f) => norm(f.name));
  const chips = item ? [] : prev.filter((f) => !present.includes(norm(f.name)));
  const hintItem = prev.find((f) => norm(f.name) === norm(name));

  const submit = (e) => {
    e.preventDefault();
    const b = parseAmount(bud);
    if (!name.trim()) return setErr("Scrivi il nome del costo.");
    if (b === null) return setErr("Inserisci il budget del mese.");
    onSave({ id: item ? item.id : uid(), month, name: name.trim(), budget: b });
  };

  return (
    <Sheet title={item ? "Modifica costo fisso" : "Nuovo costo fisso"} onClose={onClose}>
      <form onSubmit={submit}>
        {chips.length > 0 && (
          <div className="chips-wrap">
            <span className="hint">Dal mese scorso, tocca per usare il nome:</span>
            <div className="chips">
              {chips.map((f) => (
                <button type="button" key={f.id} className="chip" onClick={() => setName(f.name)}>
                  {f.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="field">
          <span>Nome</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Es. Benzina" autoComplete="off" />
        </label>
        <label className="field">
          <span>Budget del mese in euro</span>
          <input value={bud} onChange={(e) => setBud(e.target.value)} inputMode="decimal" placeholder="0,00" autoComplete="off" />
          {hintItem && <em className="hint">Mese scorso: {fmt(hintItem.budget)}</em>}
        </label>
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button type="submit" className="btn primary">
            Salva costo fisso
          </button>
          {item && !confirmDel && (
            <button type="button" className="btn ghost danger" onClick={() => setConfirmDel(true)}>
              Elimina
            </button>
          )}
          {item && confirmDel && (
            <button type="button" className="btn danger-solid" onClick={() => onDelete(item.id)}>
              Conferma eliminazione
            </button>
          )}
        </div>
        {item && confirmDel && (
          <p className="hint">Le spese già collegate restano, e diventano spese libere.</p>
        )}
      </form>
    </Sheet>
  );
}

function IncomeSheet({ item, month, data, onSave, onDelete, onClose }) {
  const [label, setLabel] = useState(item ? item.label : "Stipendio");
  const [amt, setAmt] = useState(item ? amountToText(item.amount) : "");
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  const prev = data.incomes.filter((i) => i.month === prevMonth(month));
  const match = prev.find((i) => norm(i.label) === norm(label));
  const hint = match
    ? `Mese scorso (${match.label}): ${fmt(match.amount)}`
    : prev.length
    ? `Entrate totali del mese scorso: ${fmt(sum(prev, (i) => i.amount))}`
    : "";

  const submit = (e) => {
    e.preventDefault();
    const a = parseAmount(amt);
    if (!label.trim()) return setErr("Scrivi un nome per l'entrata.");
    if (!a) return setErr("Inserisci un importo maggiore di zero.");
    onSave({ id: item ? item.id : uid(), month, label: label.trim(), amount: a });
  };

  return (
    <Sheet title={item ? "Modifica entrata" : "Nuova entrata"} onClose={onClose}>
      <form onSubmit={submit}>
        <label className="field">
          <span>Nome</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Es. Stipendio" autoComplete="off" />
        </label>
        <label className="field">
          <span>Importo in euro</span>
          <input value={amt} onChange={(e) => setAmt(e.target.value)} inputMode="decimal" placeholder="0,00" autoComplete="off" />
          {hint && <em className="hint">{hint}</em>}
        </label>
        {err && <p className="err">{err}</p>}
        <div className="actions">
          <button type="submit" className="btn primary">
            Salva entrata
          </button>
          {item && !confirmDel && (
            <button type="button" className="btn ghost danger" onClick={() => setConfirmDel(true)}>
              Elimina
            </button>
          )}
          {item && confirmDel && (
            <button type="button" className="btn danger-solid" onClick={() => onDelete(item.id)}>
              Conferma eliminazione
            </button>
          )}
        </div>
      </form>
    </Sheet>
  );
}

/* ---------- esporta / importa ---------- */
function DataTools({ data, onImport }) {
  const [out, setOut] = useState("");
  const [inp, setInp] = useState("");
  const [msg, setMsg] = useState("");
  const [confirm, setConfirm] = useState(false);
  const outRef = useRef(null);

  const doExport = async () => {
    const text = JSON.stringify({ app: "spese-mensili", version: 1, exportedAt: new Date().toISOString(), data });
    setOut(text);
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      try {
        setTimeout(() => {
          if (outRef.current) outRef.current.select();
        }, 50);
      } catch (e2) {}
    }
    setMsg(ok ? "Dati copiati. Incollali in un posto sicuro, per esempio nelle note." : "Seleziona il testo qui sotto e copialo a mano.");
  };

  const tryImport = () => {
    try {
      const parsed = JSON.parse(inp.trim());
      const clean = sanitize(parsed && parsed.data ? parsed.data : parsed);
      if (!clean) throw new Error("formato");
      if (!confirm) {
        setConfirm(true);
        setMsg(
          `Trovate ${clean.incomes.length} entrate, ${clean.fixed.length} costi fissi, ${clean.expenses.length} spese. Tocca ancora per sostituire tutti i dati attuali.`
        );
        return;
      }
      onImport(clean);
      setInp("");
      setConfirm(false);
      setMsg("Dati importati.");
    } catch (e) {
      setConfirm(false);
      setMsg("Il testo incollato non è un backup valido di Spese Mensili.");
    }
  };

  return (
    <section className="card">
      <h2>Backup dei dati</h2>
      <p className="hint">I dati stanno solo su questo telefono. Se reinstalli l'app, li perdi: fai un backup ogni tanto.</p>
      <button type="button" className="btn primary" onClick={doExport}>
        Esporta dati
      </button>
      {out && <textarea ref={outRef} className="area" readOnly value={out} rows={4} />}
      <label className="field" style={{ marginTop: 14 }}>
        <span>Incolla qui un backup per importarlo</span>
        <textarea
          className="area"
          value={inp}
          onChange={(e) => {
            setInp(e.target.value);
            setConfirm(false);
          }}
          rows={4}
          placeholder="Incolla il testo del backup"
        />
      </label>
      <button type="button" className={"btn " + (confirm ? "danger-solid" : "ghost")} disabled={!inp.trim()} onClick={tryImport}>
        {confirm ? "Sostituisci i dati attuali" : "Importa dati"}
      </button>
      {msg && <p className="note">{msg}</p>}
    </section>
  );
}

/* ---------- schermate ---------- */
function Oggi({ calc, today, setTab, openFixed }) {
  const alerts = calc.fixedRows.filter((r) => r.state !== "ok");

  if (calc.noIncome) {
    return (
      <section className="card empty">
        <h2>Inserisci le entrate del mese</h2>
        <p>Da qui l'app calcola quanto puoi spendere ogni giorno.</p>
        <button className="btn primary" onClick={() => setTab("mese")}>
          Aggiungi entrate
        </button>
      </section>
    );
  }

  const marker = calc.days > 0 ? (calc.dayNow / calc.days) * 100 : 0;
  const rows = [
    ["Entrate", fmt(calc.entrate)],
    ["Costi fissi (budget)", fmt(calc.budgetFissi)],
    ["Budget libero", fmt(calc.budgetLibero)],
    ["Speso libero", fmt(calc.speso)],
    ["Resta", fmt(calc.resta)],
    calc.isCurrent ? ["Giorni rimasti", String(calc.giorniRimasti)] : ["Giorni del mese", String(calc.days)],
    ["Media iniziale", fmt(calc.mediaIniziale) + " al giorno"],
  ];
  if (calc.sforamenti > 0) rows.splice(4, 0, ["di cui sforamenti", fmt(calc.sforamenti)]);

  return (
    <>
      {calc.isCurrent ? (
        <section className="hero">
          <div className="hero-day">{dayLabel(today)}</div>
          <div className="hero-label">Limite di oggi</div>
          <div className="hero-num">{fmt(calc.limite)}</div>
          <div className={"left" + (calc.disponibile < 0 ? " neg" : "")}>
            <div>
              <span className="left-label">Ancora disponibile oggi</span>
              <span className="left-sub">Già speso oggi {fmt(calc.oggiSpeso)}</span>
            </div>
            <strong>{fmt(Math.max(calc.disponibile, 0))}</strong>
          </div>
          {calc.resta < 0 ? (
            <p className="note bad">Hai superato il budget libero del mese di {fmt(-calc.resta)}.</p>
          ) : calc.disponibile < 0 ? (
            <p className="note warn">
              Hai superato il limite di oggi di {fmt(-calc.disponibile)}. La differenza si ripartisce sui prossimi giorni.
            </p>
          ) : calc.budgetLibero <= 0 ? (
            <p className="note warn">I costi fissi coprono tutte le entrate: non resta budget libero.</p>
          ) : null}
          {calc.domani != null && <p className="tomorrow">Domani il limite sarà di circa {fmt(calc.domani)}.</p>}
          <Track used={calc.speso} total={calc.budgetLibero} marker={marker} />
          {calc.budgetLibero > 0 && (
            <div className={"status " + (calc.scostamento >= 0 ? "under" : "over")}>
              {calc.scostamento >= 0
                ? `Sotto la media di ${fmt(calc.scostamento)}`
                : `Sopra la media di ${fmt(-calc.scostamento)}`}
            </div>
          )}
        </section>
      ) : (
        <section className="hero">
          <div className="hero-label">{calc.resta >= 0 ? "Rimasto a fine mese" : "Oltre il budget di"}</div>
          <div className="hero-num">{fmt(Math.abs(calc.resta))}</div>
          <p className="tomorrow">Budget libero del mese: {fmt(calc.budgetLibero)}</p>
          <Track used={calc.speso} total={calc.budgetLibero} />
        </section>
      )}

      {alerts.length > 0 && (
        <section className="alerts">
          {alerts.map((r) => (
            <button key={r.id} className={"alert " + r.state} onClick={() => openFixed(r)}>
              {alertText(r)}
            </button>
          ))}
        </section>
      )}

      <section className="card">
        <h2>Il mese in numeri</h2>
        <dl className="stats">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

function Spese({ groups, catLabel, today, openExpense }) {
  if (groups.length === 0) {
    return (
      <section className="card empty">
        <h2>Nessuna spesa in questo mese</h2>
        <p>Tocca "+ Spesa" per aggiungere la prima.</p>
      </section>
    );
  }
  return (
    <>
      {groups.map((g) => (
        <section className="card day" key={g.date}>
          <div className="day-head">
            <h3>{dayLabel(g.date)}</h3>
            <span>{fmt(g.total)}</span>
          </div>
          <ul className="rows">
            {g.items
              .slice()
              .reverse()
              .map((e) => (
                <li key={e.id}>
                  <button className="row" onClick={() => openExpense(e)}>
                    <span className="row-main">
                      <span className="row-title">{e.desc}</span>
                      <span className="row-sub">
                        {catLabel(e)}
                        {e.date > today ? " (programmata)" : ""}
                      </span>
                    </span>
                    <span className="row-amt">{fmt(e.amount)}</span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Fissi({ calc, openFixed, addFixed }) {
  return (
    <>
      {calc.fixedRows.length === 0 && (
        <section className="card empty">
          <h2>Nessun costo fisso</h2>
          <p>Crea i costi che tornano ogni mese (benzina, luce, internet...) e dai a ciascuno un budget.</p>
        </section>
      )}
      {calc.fixedRows.map((r) => (
        <button key={r.id} className={"card fixed " + r.state} onClick={() => openFixed(r)}>
          <div className="fixed-head">
            <h3>{r.name}</h3>
            <span className="fixed-left">{r.resta >= 0 ? `Resta ${fmt(r.resta)}` : `Oltre di ${fmt(-r.resta)}`}</span>
          </div>
          <div className="bar">
            <div className="bar-fill" style={{ width: pctOf(r.speso, r.budget) + "%" }} />
          </div>
          <div className="fixed-foot">
            <span>Già speso {fmt(r.speso)}</span>
            <span>Budget {fmt(r.budget)}</span>
          </div>
          {r.state !== "ok" && <p className="alert-inline">{alertText(r)}</p>}
        </button>
      ))}
      <button className="btn primary wide" onClick={addFixed}>
        Aggiungi costo fisso
      </button>
    </>
  );
}

function Mese({ data, viewMonth, today, months, calcFor, openIncome, addIncome, goMonth, onImport }) {
  const incomes = data.incomes.filter((i) => i.month === viewMonth);
  const total = sum(incomes, (i) => i.amount);
  return (
    <>
      <section className="card">
        <h2>Entrate di {monthLabel(viewMonth)}</h2>
        {incomes.length === 0 && <p className="hint">Nessuna entrata inserita.</p>}
        <ul className="rows">
          {incomes.map((i) => (
            <li key={i.id}>
              <button className="row" onClick={() => openIncome(i)}>
                <span className="row-main">
                  <span className="row-title">{i.label}</span>
                </span>
                <span className="row-amt">{fmt(i.amount)}</span>
              </button>
            </li>
          ))}
        </ul>
        {incomes.length > 0 && (
          <div className="total">
            <span>Totale entrate</span>
            <strong>{fmt(total)}</strong>
          </div>
        )}
        <button className="btn primary" onClick={addIncome}>
          Aggiungi entrata
        </button>
      </section>

      <section className="card">
        <h2>Mesi</h2>
        <ul className="rows">
          {months
            .slice()
            .reverse()
            .map((m) => {
              const c = calcFor(m);
              return (
                <li key={m}>
                  <button className={"row" + (m === viewMonth ? " sel" : "")} onClick={() => goMonth(m)}>
                    <span className="row-main">
                      <span className="row-title">{monthLabel(m)}</span>
                      <span className="row-sub">
                        {c.noIncome ? "Nessuna entrata" : `Entrate ${fmt(c.entrate)}, speso ${fmt(c.spesoTotale)}`}
                      </span>
                    </span>
                    {!c.noIncome && <span className="row-amt">{fmt(c.resta)}</span>}
                  </button>
                </li>
              );
            })}
        </ul>
        <p className="hint">La cifra a destra è quanto resta del budget libero.</p>
      </section>

      <DataTools data={data} onImport={onImport} />
    </>
  );
}

/* ---------- app ---------- */
export default function App() {
  const [data, setData] = useState(loadData);
  const [today, setToday] = useState(() => dateStr(new Date()));
  const curMonth = today.slice(0, 7);
  const [viewMonth, setViewMonth] = useState(() => dateStr(new Date()).slice(0, 7));
  const [tab, setTab] = useState("oggi");
  const [sheet, setSheet] = useState(null);

  // salvataggio automatico
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
    } catch (e) {}
  }, [data]);

  // la data si aggiorna da sola (anche a mezzanotte)
  useEffect(() => {
    const tick = () => setToday((p) => {
      const n = dateStr(new Date());
      return n === p ? p : n;
    });
    const id = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, []);

  // cambio mese: se stavi guardando il mese corrente, passa al nuovo
  const lastCur = useRef(curMonth);
  useEffect(() => {
    if (lastCur.current !== curMonth) {
      setViewMonth((v) => (v === lastCur.current ? curMonth : v));
      lastCur.current = curMonth;
    }
  }, [curMonth]);

  const months = useMemo(() => {
    const s = new Set([curMonth, viewMonth]);
    data.incomes.forEach((i) => s.add(i.month));
    data.fixed.forEach((f) => s.add(f.month));
    data.expenses.forEach((e) => s.add(monthOf(e.date)));
    return [...s].filter((m) => m <= curMonth).sort();
  }, [data, curMonth, viewMonth]);
  const prevM = months.filter((m) => m < viewMonth).pop();
  const nextM = months.find((m) => m > viewMonth);

  const calc = useMemo(() => compute(data, viewMonth, today), [data, viewMonth, today]);
  const calcFor = (m) => compute(data, m, today);

  const groups = useMemo(() => {
    const map = {};
    data.expenses
      .filter((e) => monthOf(e.date) === viewMonth)
      .forEach((e) => {
        (map[e.date] = map[e.date] || []).push(e);
      });
    return Object.keys(map)
      .sort()
      .reverse()
      .map((d) => ({ date: d, items: map[d], total: sum(map[d], (e) => e.amount) }));
  }, [data.expenses, viewMonth]);

  const catLabel = (e) =>
    e.cat.type === "fixed" ? (data.fixed.find((f) => f.id === e.cat.id) || {}).name || "Costo fisso" : e.cat.label;

  const upsert = (list, item) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
  const close = () => setSheet(null);

  const saveExpense = (e) => {
    setData((d) => ({ ...d, expenses: upsert(d.expenses, e) }));
    close();
  };
  const delExpense = (id) => {
    setData((d) => ({ ...d, expenses: d.expenses.filter((x) => x.id !== id) }));
    close();
  };
  const saveFixed = (f) => {
    setData((d) => ({ ...d, fixed: upsert(d.fixed, f) }));
    close();
  };
  const delFixed = (id) => {
    setData((d) => {
      const f = d.fixed.find((x) => x.id === id);
      return {
        ...d,
        fixed: d.fixed.filter((x) => x.id !== id),
        expenses: d.expenses.map((e) =>
          e.cat.type === "fixed" && e.cat.id === id ? { ...e, cat: { type: "free", label: f ? f.name : "Altro" } } : e
        ),
      };
    });
    close();
  };
  const saveIncome = (i) => {
    setData((d) => ({ ...d, incomes: upsert(d.incomes, i) }));
    close();
  };
  const delIncome = (id) => {
    setData((d) => ({ ...d, incomes: d.incomes.filter((x) => x.id !== id) }));
    close();
  };

  const defaultDate = viewMonth === curMonth ? today : `${viewMonth}-${pad(daysIn(viewMonth))}`;
  const showFab = !sheet && (tab === "oggi" || tab === "spese");

  return (
    <div className="app">
      <style>{CSS}</style>

      <header className="top">
        <button className="nav" disabled={!prevM} onClick={() => setViewMonth(prevM)} aria-label="Mese precedente">
          ‹
        </button>
        <div className="mtitle">
          {monthLabel(viewMonth)}
          {viewMonth !== curMonth && <small>Mese passato</small>}
        </div>
        <button className="nav" disabled={!nextM} onClick={() => setViewMonth(nextM)} aria-label="Mese successivo">
          ›
        </button>
      </header>

      <main>
        {tab === "oggi" && (
          <Oggi calc={calc} today={today} setTab={setTab} openFixed={(r) => setSheet({ kind: "fixed", item: r })} />
        )}
        {tab === "spese" && (
          <Spese groups={groups} catLabel={catLabel} today={today} openExpense={(e) => setSheet({ kind: "expense", item: e })} />
        )}
        {tab === "fissi" && (
          <Fissi
            calc={calc}
            openFixed={(r) => setSheet({ kind: "fixed", item: r })}
            addFixed={() => setSheet({ kind: "fixed", item: null })}
          />
        )}
        {tab === "mese" && (
          <Mese
            data={data}
            viewMonth={viewMonth}
            today={today}
            months={months}
            calcFor={calcFor}
            openIncome={(i) => setSheet({ kind: "income", item: i })}
            addIncome={() => setSheet({ kind: "income", item: null })}
            goMonth={(m) => {
              setViewMonth(m);
              setTab("oggi");
            }}
            onImport={(clean) => {
              setData(clean);
            }}
          />
        )}
      </main>

      {showFab && (
        <button className="fab" onClick={() => setSheet({ kind: "expense", item: null })}>
          + Spesa
        </button>
      )}

      <nav className="tabs">
        {[
          ["oggi", "Oggi"],
          ["spese", "Spese"],
          ["fissi", "Costi fissi"],
          ["mese", "Mese"],
        ].map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </nav>

      {sheet && sheet.kind === "expense" && (
        <ExpenseSheet item={sheet.item} data={data} defaultDate={defaultDate} onSave={saveExpense} onDelete={delExpense} onClose={close} />
      )}
      {sheet && sheet.kind === "fixed" && (
        <FixedSheet item={sheet.item} month={viewMonth} data={data} onSave={saveFixed} onDelete={delFixed} onClose={close} />
      )}
      {sheet && sheet.kind === "income" && (
        <IncomeSheet item={sheet.item} month={viewMonth} data={data} onSave={saveIncome} onDelete={delIncome} onClose={close} />
      )}
    </div>
  );
}

/* ---------- stili ---------- */
const CSS = `
:root{--bg:#EDF2F0;--card:#FFFFFF;--ink:#12242A;--mute:#5A6D74;--line:#D3DEDB;--brand:#0E6B63;--brand-ink:#FFFFFF;--soft:#DCEBE7;
--ok:#1F7A54;--okbg:#DDF1E6;--warn:#8A5300;--warnbg:#FFEFD0;--bad:#A8231B;--badbg:#FBDFDB}
@media (prefers-color-scheme: dark){:root{--bg:#0E181B;--card:#16252A;--ink:#E5EEEC;--mute:#9AB0B0;--line:#27393E;--brand:#4FC4B2;--brand-ink:#06201C;--soft:#1D3A3A;
--ok:#6FD3A1;--okbg:#17352A;--warn:#F0B35A;--warnbg:#3A2D12;--bad:#FF8F85;--badbg:#401A17}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body,#root{margin:0;min-height:100%}
body{background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums;font-size:16px;line-height:1.35}
button{font:inherit;color:inherit;cursor:pointer}
h2,h3{margin:0}
.app{max-width:560px;margin:0 auto;padding:calc(env(safe-area-inset-top,0px) + 10px) 14px calc(env(safe-area-inset-bottom,0px) + 150px)}
.top{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.mtitle{font-size:18px;font-weight:700;text-align:center;display:flex;flex-direction:column}
.mtitle small{font-size:12px;font-weight:500;color:var(--mute)}
.nav{width:44px;height:44px;border-radius:12px;border:1px solid var(--line);background:var(--card);font-size:24px;line-height:1}
.nav:disabled{opacity:.3}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:12px;display:block;width:100%;text-align:left}
.card h2{font-size:17px;margin-bottom:10px}
.empty{text-align:left}
.empty p{color:var(--mute);margin:0 0 14px}
.hero{background:var(--brand);color:var(--brand-ink);border-radius:22px;padding:20px 18px 18px;margin-bottom:12px}
.hero-day{font-size:13px;opacity:.85}
.hero-label{font-size:15px;font-weight:600;margin-top:8px;opacity:.95}
.hero-num{font-size:52px;font-weight:800;letter-spacing:-1.5px;line-height:1.05;margin:2px 0 14px}
.left{display:flex;justify-content:space-between;align-items:center;gap:10px;background:rgba(255,255,255,.16);border-radius:14px;padding:12px 14px}
.left-label{display:block;font-weight:700}
.left-sub{display:block;font-size:13px;opacity:.85}
.left strong{font-size:24px}
.left.neg{background:rgba(0,0,0,.28)}
.tomorrow{margin:12px 0 14px;font-size:14px;opacity:.92}
.hero .note{margin:12px 0 0;padding:10px 12px;border-radius:12px;font-size:14px;font-weight:600}
.hero .note.bad{background:var(--badbg);color:var(--bad)}
.hero .note.warn{background:var(--warnbg);color:var(--warn)}
.track{position:relative;height:12px;border-radius:99px;background:rgba(255,255,255,.28)}
.fill{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:var(--brand-ink)}
.mark{position:absolute;top:-4px;width:3px;height:20px;border-radius:2px;background:#FFC857;transform:translateX(-50%)}
.track-cap{display:flex;justify-content:space-between;font-size:12px;opacity:.9;margin-top:6px}
.status{margin-top:14px;display:inline-block;padding:7px 12px;border-radius:99px;font-weight:700;font-size:14px}
.status.under{background:var(--okbg);color:var(--ok)}
.status.over{background:var(--warnbg);color:var(--warn)}
.alerts{display:flex;flex-direction:column;gap:8px;margin-bottom:12px}
.alert{border:0;border-radius:12px;padding:12px 14px;text-align:left;font-weight:600}
.alert.warn{background:var(--warnbg);color:var(--warn)}
.alert.done,.alert.over{background:var(--badbg);color:var(--bad)}
.stats{margin:0;display:grid;grid-template-columns:1fr 1fr;gap:12px 10px}
.stats dt{font-size:13px;color:var(--mute)}
.stats dd{margin:2px 0 0;font-size:17px;font-weight:700}
.day-head{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px}
.day-head h3{font-size:15px}
.day-head span{font-weight:700}
.rows{list-style:none;margin:0;padding:0}
.row{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;background:none;border:0;border-top:1px solid var(--line);padding:12px 2px;text-align:left}
.rows li:first-child .row{border-top:0}
.row.sel .row-title{color:var(--brand)}
.row-main{display:flex;flex-direction:column;min-width:0}
.row-title{font-weight:600;overflow-wrap:anywhere}
.row-sub{font-size:13px;color:var(--mute)}
.row-amt{font-weight:700;white-space:nowrap}
.total{display:flex;justify-content:space-between;border-top:2px solid var(--line);padding:12px 2px;margin-bottom:6px}
.fixed{cursor:pointer}
.fixed-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.fixed-head h3{font-size:17px}
.fixed-left{font-weight:700}
.bar{height:10px;border-radius:99px;background:var(--soft);margin:10px 0 8px;overflow:hidden}
.bar-fill{height:100%;border-radius:99px;background:var(--brand)}
.fixed.warn .bar-fill{background:#D9922B}
.fixed.done .bar-fill,.fixed.over .bar-fill{background:#C93A2E}
.fixed.warn{border-color:#D9922B}
.fixed.done,.fixed.over{border-color:#C93A2E}
.fixed-foot{display:flex;justify-content:space-between;font-size:13px;color:var(--mute)}
.alert-inline{margin:10px 0 0;font-weight:600;font-size:14px}
.fixed.warn .alert-inline{color:var(--warn)}
.fixed.done .alert-inline,.fixed.over .alert-inline{color:var(--bad)}
.btn{border-radius:12px;border:1px solid var(--line);background:var(--card);padding:13px 16px;font-weight:700;min-height:48px}
.btn.primary{background:var(--brand);color:var(--brand-ink);border-color:var(--brand)}
.btn.ghost{background:none}
.btn.danger{color:var(--bad);border-color:var(--bad)}
.btn.danger-solid{background:var(--bad);color:#fff;border-color:var(--bad)}
.btn:disabled{opacity:.45}
.btn.wide{width:100%}
.fab{position:fixed;right:16px;bottom:calc(env(safe-area-inset-bottom,0px) + 76px);background:var(--brand);color:var(--brand-ink);border:0;border-radius:99px;padding:15px 22px;font-weight:800;font-size:16px;box-shadow:0 6px 18px rgba(0,0,0,.28)}
.tabs{position:fixed;left:0;right:0;bottom:0;display:flex;background:var(--card);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom,0px)}
.tabs button{flex:1;border:0;background:none;padding:16px 4px;font-weight:600;color:var(--mute);border-top:3px solid transparent}
.tabs button.on{color:var(--brand);border-top-color:var(--brand)}
.overlay{position:fixed;inset:0;background:rgba(5,15,18,.55);display:flex;align-items:flex-end;justify-content:center;z-index:20}
.sheet{background:var(--card);width:100%;max-width:560px;max-height:92vh;overflow-y:auto;border-radius:22px 22px 0 0;padding:16px 16px calc(env(safe-area-inset-bottom,0px) + 18px);animation:up .18s ease-out}
@keyframes up{from{transform:translateY(24px);opacity:.4}to{transform:none;opacity:1}}
@media (prefers-reduced-motion: reduce){.sheet{animation:none}}
.sheet-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}
.sheet-head h2{font-size:19px}
.x{width:40px;height:40px;border-radius:10px;border:0;background:var(--soft);font-size:16px}
.field{display:block;margin-bottom:12px}
.field>span{display:block;font-size:14px;font-weight:600;margin-bottom:5px}
input,select,textarea{width:100%;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:12px;padding:13px 12px;min-height:48px}
input:focus,select:focus,textarea:focus,button:focus-visible{outline:3px solid var(--brand);outline-offset:1px}
.area{margin-top:10px;font-size:13px}
.hint{display:block;color:var(--mute);font-size:13px;font-style:normal;margin:5px 0 0}
p.hint{margin:0 0 12px}
.err{color:var(--bad);font-weight:600;margin:0 0 10px}
.note{margin:10px 0 0;font-size:14px}
.actions{display:flex;gap:10px;flex-wrap:wrap}
.actions .btn{flex:1 1 140px}
.chips-wrap{margin-bottom:12px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}
.chip{border:1px solid var(--line);background:var(--soft);border-radius:99px;padding:9px 14px;font-weight:600}
`;
