import { useEffect, useMemo, useState } from "react";
import type { Hex } from "viem";

import {
  BOOK,
  CLASSICAL_SIGNATURE_BYTES,
  MAX_NOTE_BYTES,
  ML_DSA_87_SIGNATURE_BYTES,
  alreadyPressed,
  askPress,
  autographText,
  b64ToHex,
  checkOnChain,
  explorerBlock,
  explorerTx,
  fingerprint,
  hexToB64url,
  keyStatus,
  noteBytes,
  office,
  postageMessage,
  readBook,
  short,
  toEvm,
  toQor,
  type Autograph,
} from "./lib/chain";
import { broadcast, connect, hasQorex, signText, type Account } from "./lib/qorex";
import { inkStrokes } from "./lib/ink";

// ------------------------------------------------------------------ routing

function useRoute(): string {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function go(path: string) {
  window.location.hash = path;
  window.scrollTo(0, 0);
}

function params(hash: string): URLSearchParams {
  const q = hash.indexOf("?");
  return new URLSearchParams(q >= 0 ? hash.slice(q + 1) : "");
}

// ------------------------------------------------------------------ slip codec

type Slip = { s: Hex; r: Hex; n: string; k: string; p: Hex; c?: Hex | null };

function encodeSlip(x: Slip): string {
  const json = JSON.stringify({ s: x.s, r: x.r, n: x.n, k: x.k, p: hexToB64url(x.p), c: x.c ? hexToB64url(x.c) : undefined });
  return btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeSlip(code: string): Slip {
  const json = decodeURIComponent(escape(atob(code.replace(/-/g, "+").replace(/_/g, "/"))));
  const o = JSON.parse(json);
  return { s: o.s, r: o.r, n: o.n, k: o.k, p: b64ToHex(o.p), c: o.c ? b64ToHex(o.c) : null };
}

// ------------------------------------------------------------------ ink

function Ink({ sig, width, height, step, className }: { sig: Hex; width: number; height: number; step?: number; className?: string }) {
  const strokes = useMemo(() => inkStrokes(sig, { width, height, step }), [sig, width, height, step]);
  return (
    <svg className={className ?? "ink"} viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Signature drawn from its bytes">
      {strokes.map((s, i) => (
        <path key={i} d={s.d} strokeWidth={s.w} />
      ))}
    </svg>
  );
}

/** Both signatures at the same scale per byte, so the lengths are honest. */
function Compare({ classical, pq }: { classical: Hex | null; pq: Hex }) {
  const W = 960;
  const step = (W - 24) / ML_DSA_87_SIGNATURE_BYTES;
  const classicalLen = classical ? (classical.length - 2) / 2 : CLASSICAL_SIGNATURE_BYTES;
  return (
    <div className="compare">
      {classical && (
        <div className="row">
          <div className="label">
            <b>{classicalLen} bytes</b> classical secp256k1
          </div>
          <Ink sig={classical} width={W} height={70} step={step} className="ink faint" />
        </div>
      )}
      <div className="row">
        <div className="label">
          <b>{ML_DSA_87_SIGNATURE_BYTES.toLocaleString()} bytes</b> post-quantum ML-DSA-87
        </div>
        <Ink sig={pq} width={W} height={150} step={step} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ shared bits

function Who({ a }: { a: Hex }) {
  return (
    <a className="who" href={`#/book/${a}`} title={`${toQor(a)}\n${a}`}>
      {short(toQor(a))}
    </a>
  );
}

function Verdict({ state }: { state: "idle" | "checking" | "genuine" | "refused" | "error" }) {
  if (state === "idle") return null;
  const text = {
    checking: "Asking the chain…",
    genuine: "In their hand. The chain checked this ML-DSA-87 signature against the key registered for the signer.",
    refused: "Not in their hand. The chain refused this signature.",
    error: "Could not reach the chain. Try again.",
  }[state];
  return <p className={`verdict ${state}`}>{text}</p>;
}

// One wallet connection for the whole app, so moving between pages keeps it.
let sharedAccount: Account | null = null;
const accountListeners = new Set<(a: Account | null) => void>();

function useAccount() {
  const [acct, setAcct] = useState<Account | null>(sharedAccount);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    accountListeners.add(setAcct);
    return () => {
      accountListeners.delete(setAcct);
    };
  }, []);
  async function doConnect() {
    setErr(null);
    try {
      sharedAccount = await connect();
      accountListeners.forEach((f) => f(sharedAccount));
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  return { acct, err, doConnect };
}

function ConnectBar({ acct, err, doConnect }: ReturnType<typeof useAccount>) {
  if (acct) return <p className="connected">Connected as <code>{short(acct.qor)}</code> on qorechain-diana</p>;
  return (
    <div className="connect">
      {hasQorex() ? (
        <button className="primary" onClick={doConnect}>Connect QoreX</button>
      ) : (
        <p>
          Longhand needs the <a href="https://qorechain.io/qorex" target="_blank" rel="noreferrer">QoreX wallet</a>, switched to Testnet.
        </p>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ pages

function Home() {
  const [book, setBook] = useState<Autograph[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    readBook().then(setBook).catch((e) => setErr(String(e?.message ?? e)));
  }, []);
  const latest = book?.[0];
  return (
    <>
      <section className="hero">
        <h1>Autographs, written in the post-quantum hand.</h1>
        <p className="lede">
          A classical signature is 65 bytes. A QoreChain post-quantum signature is 4,627. Longhand asks the signer's QoreX
          wallet for an ML-DSA-87 signature over a dedication, draws every byte of it as ink, and lets the chain itself
          refuse any forgery.
        </p>
        <div className="actions">
          <button className="primary" onClick={() => go("#/write")}>Write an autograph</button>
          <button onClick={() => go("#/ask")}>Ask someone for one</button>
        </div>
        {latest && (
          <figure className="hero-ink" onClick={() => go(`#/a/${latest.id}`)}>
            <Ink sig={latest.pqSignature} width={960} height={190} />
            <figcaption>
              “{latest.note}” <span>No. {latest.id.toString()}, from <Who a={latest.signer} /> to <Who a={latest.recipient} /></span>
            </figcaption>
          </figure>
        )}
      </section>

      <section>
        <h2>From the book</h2>
        {err && <p className="error">{err}</p>}
        {!book && !err && <p className="muted">Reading the book from qorechain-diana…</p>}
        {book && book.length === 0 && <p className="muted">The book is empty. Write the first autograph.</p>}
        <div className="grid">{book?.map((a) => <Card key={a.id.toString()} a={a} />)}</div>
      </section>

      <section className="how">
        <h2>How it works</h2>
        <ol>
          <li><b>The text.</b> The book contract builds one short dedication that names the signer, the recipient, the book and a serial. QoreX shows exactly that text.</li>
          <li><b>The hand.</b> QoreX signs it with the account's ML-DSA-87 key (and its classical key). Nothing is sent yet, and nothing costs a fee.</li>
          <li><b>The post.</b> The signer or the recipient pays a little test-QOR postage with an ordinary QoreX send, hybrid-signed, with the autograph's fingerprint in the memo. The press office checks the postage on chain and presses the autograph into the book with its own hybrid-signed transaction.</li>
          <li><b>The book.</b> On every press the contract reads the signer's registered key with <code>pqcKeyStatus</code> and checks the signature with <code>pqcVerify</code>, so not even the press office can forge an autograph.</li>
          <li><b>The refusal.</b> A different key, one changed letter, another recipient, another book or a second press of the same autograph: the chain says no.</li>
        </ol>
      </section>
    </>
  );
}

function Card({ a }: { a: Autograph }) {
  return (
    <article className="card" onClick={() => go(`#/a/${a.id}`)}>
      <Ink sig={a.pqSignature} width={520} height={120} />
      <p className="note">“{a.note}”</p>
      <p className="meta">
        No. {a.id.toString()} · <Who a={a.signer} /> → <Who a={a.recipient} />
      </p>
    </article>
  );
}

function Ask() {
  const account = useAccount();
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);
  const link = account.acct
    ? `${window.location.origin}${window.location.pathname}#/write?to=${account.acct.qor}${note ? `&note=${encodeURIComponent(note)}` : ""}`
    : "";
  return (
    <section className="page">
      <h1>Ask for an autograph</h1>
      <p className="lede">Send this link to the person you admire. They open it, write in their own hand, and the autograph is yours.</p>
      <ConnectBar {...account} />
      {account.acct && (
        <>
          <label>
            Suggest a dedication (optional)
            <input value={note} maxLength={MAX_NOTE_BYTES} onChange={(e) => setNote(e.target.value)} placeholder="For Rajeev, who builds before Q-Day" />
          </label>
          <div className="linkbox">
            <code>{link}</code>
            <button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>{copied ? "Copied" : "Copy link"}</button>
          </div>
        </>
      )}
    </section>
  );
}

function Write({ hash }: { hash: string }) {
  const p = params(hash);
  const account = useAccount();
  const [to, setTo] = useState(p.get("to") ?? "");
  const [note, setNote] = useState(p.get("note") ?? "");
  const [serial] = useState(() => BigInt(Date.now()));
  const [text, setText] = useState<string | null>(null);
  const [textErr, setTextErr] = useState<string | null>(null);
  const [keyOk, setKeyOk] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const recipient = useMemo(() => {
    try {
      return toEvm(to);
    } catch {
      return null;
    }
  }, [to]);

  useEffect(() => {
    if (!account.acct) return;
    keyStatus(account.acct.evm).then((k) => setKeyOk(k.registered && k.algorithmId === 1)).catch(() => setKeyOk(null));
  }, [account.acct]);

  useEffect(() => {
    setText(null);
    setTextErr(null);
    if (!account.acct || !recipient || !note) return;
    if (noteBytes(note) > MAX_NOTE_BYTES || /[\r\n]/.test(note)) {
      setTextErr(`One line, up to ${MAX_NOTE_BYTES} bytes.`);
      return;
    }
    const t = setTimeout(() => {
      autographText(account.acct!.evm, recipient, note, serial).then(setText).catch((e) => setTextErr(String(e?.shortMessage ?? e?.message ?? e)));
    }, 250);
    return () => clearTimeout(t);
  }, [account.acct, recipient, note, serial]);

  async function sign() {
    if (!account.acct || !recipient || !text) return;
    setBusy(true);
    setErr(null);
    try {
      const sig = await signText(account.acct, text);
      const s: Slip = { s: account.acct.evm, r: recipient, n: note, k: serial.toString(), p: sig.pq, c: sig.classical };
      const ok = await checkOnChain(s.s, s.r, s.n, BigInt(s.k), s.p);
      if (!ok) throw new Error("QoreX signed, but the chain does not accept this signature for your registered key.");
      // The slip lives in the URL, so a reload or a shared link never loses it.
      go(`#/slip/${encodeSlip(s)}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <h1>Write an autograph</h1>
      <ConnectBar {...account} />
      {account.acct && keyOk === false && (
        <p className="error">This account has no ML-DSA-87 key registered on testnet yet. Send any QoreX transaction once (it registers the key), then come back.</p>
      )}
      {account.acct && (
        <>
          <label>
            For (qor1… or 0x…)
            <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="qor1…" spellCheck={false} />
          </label>
          <label>
            Dedication <span className="muted">{noteBytes(note)}/{MAX_NOTE_BYTES} bytes, one line</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="To Asha, see you on the other side of Q-Day" />
          </label>
          {textErr && <p className="error">{textErr}</p>}
          {text && (
            <>
              <p className="muted">QoreX will show you exactly this text:</p>
              <pre className="paper">{text}</pre>
              <button className="primary" disabled={busy || keyOk === false} onClick={sign}>
                {busy ? "Waiting for QoreX…" : "Sign in QoreX"}
              </button>
            </>
          )}
          {err && <p className="error">{err}</p>}
        </>
      )}
    </section>
  );
}

function SlipView({ slip }: { slip: Slip }) {
  const account = useAccount();
  const [state, setState] = useState<"idle" | "checking" | "genuine" | "refused" | "error">("checking");
  const [pressedAlready, setPressedAlready] = useState<boolean | null>(null);
  const [forged, setForged] = useState<{ n: string; p: Hex } | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [step, setStep] = useState<string | null>(null);

  const note = forged?.n ?? slip.n;
  const pq = forged?.p ?? slip.p;
  const link = `${window.location.origin}${window.location.pathname}#/slip/${encodeSlip(slip)}`;

  useEffect(() => {
    setState("checking");
    checkOnChain(slip.s, slip.r, note, BigInt(slip.k), pq)
      .then((ok) => setState(ok ? "genuine" : "refused"))
      .catch(() => setState("error"));
    alreadyPressed(slip.s, slip.r, slip.n, BigInt(slip.k)).then(setPressedAlready).catch(() => setPressedAlready(null));
  }, [note, pq, slip]);

  function forgeLetter() {
    const n = slip.n.length > 1 ? slip.n.slice(0, -1) + (slip.n.endsWith("!") ? "?" : "!") : slip.n + "!";
    setForged({ n, p: slip.p });
    setResult(null);
  }
  function forgeByte() {
    const i = 2 + 2 * 2000;
    const byte = parseInt(slip.p.slice(i, i + 2), 16) ^ 0x01;
    setForged({ n: slip.n, p: (slip.p.slice(0, i) + byte.toString(16).padStart(2, "0") + slip.p.slice(i + 2)) as Hex });
    setResult(null);
  }

  async function press() {
    if (!account.acct) return;
    setBusy(true);
    setResult(null);
    try {
      if (forged) {
        // The chain already said no; the press office asks the chain again and refuses too.
        const r = await askPress({ signer: slip.s, recipient: slip.r, note, serial: slip.k, pq, postageTx: "0".repeat(64) });
        setResult({ ok: false, text: r.error ?? "Refused." });
        return;
      }
      const me = account.acct.evm.toLowerCase();
      if (me !== slip.s.toLowerCase() && me !== slip.r.toLowerCase()) {
        throw new Error("Postage is paid by the signer or the recipient. Connect one of their wallets.");
      }
      const [{ office: officeQor, postageUqor }, fp] = await Promise.all([office(), fingerprint(slip.s, slip.r, slip.n, BigInt(slip.k))]);
      setStep(`Paying ${Number(postageUqor) / 1e6} test QOR postage in QoreX…`);
      const paid = await broadcast([postageMessage(account.acct.qor, officeQor, postageUqor)], `longhand:${fp}`);
      setStep("Postage paid. The press office is checking it on chain and pressing…");
      const r = await askPress({ signer: slip.s, recipient: slip.r, note, serial: slip.k, pq, postageTx: paid.txHash });
      if (!r.ok) throw new Error(r.error ?? "The press office refused.");
      setResult({ ok: true, text: `Pressed into the book as No. ${BigInt(r.total ?? "1") - 1n}.`, hash: r.pressTx });
      setPressedAlready(true);
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setStep(null);
      setBusy(false);
    }
  }

  return (
    <section className="page">
      <h1>A signed autograph</h1>
      <p className="lede">
        “{note}” <span className="muted">from <Who a={slip.s} /> to <Who a={slip.r} /></span>
      </p>
      <Compare classical={forged ? null : slip.c ?? null} pq={pq} />
      <Verdict state={state} />
      {forged && <p className="muted">You are looking at a forgery: {forged.n !== slip.n ? "one letter of the note was changed" : "one byte of the signature was flipped"}. <button className="link" onClick={() => setForged(null)}>Back to the real one</button></p>}

      <div className="actions">
        {pressedAlready && !forged ? (
          <p className="muted">This autograph is already in the book.</p>
        ) : account.acct ? (
          <button className="primary" disabled={busy} onClick={press}>
            {busy ? "Working…" : forged ? "Try to press the forgery" : "Pay postage and press"}
          </button>
        ) : (
          <ConnectBar {...account} />
        )}
        {!forged && (
          <button onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true))}>
            {copied ? "Slip link copied" : "Copy slip link"}
          </button>
        )}
      </div>
      {step && <p className="verdict checking">{step}</p>}
      {result && (
        <p className={result.ok ? "verdict genuine" : "verdict refused"}>
          {result.text} {result.hash && <><a href={explorerTx(result.hash)} target="_blank" rel="noreferrer">View the transaction</a> <span className="muted">(set the explorer to Testnet)</span></>}
        </p>
      )}

      <details className="lab">
        <summary>Forgery lab</summary>
        <p>Change the autograph and ask the chain again. Then try to press it: the press office asks the chain too, and refuses before any postage is taken.</p>
        <div className="actions">
          <button onClick={forgeLetter}>Change one letter</button>
          <button onClick={forgeByte}>Flip one signature byte</button>
        </div>
      </details>
      <p className="fine">
        The signature covers <code>qorechain-msg-v1|qorechain-diana|</code> followed by the text, so it cannot be replayed as a transaction, in another book or on another chain.
      </p>
    </section>
  );
}

function Entry({ id }: { id: bigint }) {
  const [a, setA] = useState<Autograph | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "genuine" | "refused" | "error">("idle");
  useEffect(() => {
    readBook({ id }).then((x) => (x[0] ? setA(x[0]) : setErr("No autograph with that number."))).catch((e) => setErr(String(e?.message ?? e)));
  }, [id]);
  async function recheck() {
    if (!a) return;
    setState("checking");
    try {
      setState((await checkOnChain(a.signer, a.recipient, a.note, a.serial, a.pqSignature)) ? "genuine" : "refused");
    } catch {
      setState("error");
    }
  }
  if (err) return <section className="page"><p className="error">{err}</p></section>;
  if (!a) return <section className="page"><p className="muted">Opening the book…</p></section>;
  return (
    <section className="page">
      <p className="eyebrow">Autograph No. {a.id.toString()}</p>
      <h1 className="note-title">“{a.note}”</h1>
      <p className="lede">from <Who a={a.signer} /> to <Who a={a.recipient} /></p>
      <Ink sig={a.pqSignature} width={960} height={240} />
      <p className="muted">{ML_DSA_87_SIGNATURE_BYTES.toLocaleString()} bytes of ML-DSA-87, drawn byte by byte. Pressed in block {a.blockNumber.toString()}.</p>
      <div className="actions">
        <button className="primary" onClick={recheck}>Check it on chain again</button>
        <a className="button" href={explorerBlock(a.blockNumber)} target="_blank" rel="noreferrer">Block {a.blockNumber.toString()}</a>
      </div>
      <Verdict state={state} />
    </section>
  );
}

function BookOf({ addr }: { addr: string }) {
  const evm = useMemo(() => {
    try {
      return toEvm(addr);
    } catch {
      return null;
    }
  }, [addr]);
  const [recv, setRecv] = useState<Autograph[] | null>(null);
  const [given, setGiven] = useState<Autograph[] | null>(null);
  useEffect(() => {
    if (!evm) return;
    readBook({ recipient: evm }).then(setRecv).catch(() => setRecv([]));
    readBook({ signer: evm }).then(setGiven).catch(() => setGiven([]));
  }, [evm]);
  if (!evm) return <section className="page"><p className="error">Not an address.</p></section>;
  return (
    <section className="page">
      <h1>The book of {short(toQor(evm))}</h1>
      <h2>Received</h2>
      {!recv ? <p className="muted">Reading…</p> : recv.length === 0 ? <p className="muted">None yet.</p> : <div className="grid">{recv.map((a) => <Card key={a.id.toString()} a={a} />)}</div>}
      <h2>Signed for others</h2>
      {!given ? <p className="muted">Reading…</p> : given.length === 0 ? <p className="muted">None yet.</p> : <div className="grid">{given.map((a) => <Card key={a.id.toString()} a={a} />)}</div>}
    </section>
  );
}

// ------------------------------------------------------------------ shell

export function App(): JSX.Element {
  const hash = useRoute();
  let page: JSX.Element;
  try {
    if (hash.startsWith("#/write")) page = <Write hash={hash} />;
    else if (hash.startsWith("#/ask")) page = <Ask />;
    else if (hash.startsWith("#/slip/")) page = <SlipView slip={decodeSlip(hash.slice("#/slip/".length))} />;
    else if (hash.startsWith("#/a/")) page = <Entry id={BigInt(hash.slice(4))} />;
    else if (hash.startsWith("#/book/")) page = <BookOf addr={hash.slice(7)} />;
    else page = <Home />;
  } catch {
    page = <section className="page"><p className="error">That link is damaged.</p></section>;
  }
  return (
    <div className="shell">
      <header>
        <a className="wordmark" href="#/">Longhand</a>
        <nav>
          <a href="#/">Book</a>
          <a href="#/write">Write</a>
          <a href="#/ask">Ask</a>
        </nav>
      </header>
      <main>{page}</main>
      <footer>
        Book contract <a href={`https://explore.qore.network/address/${BOOK}`} target="_blank" rel="noreferrer"><code>{short(BOOK)}</code></a> on qorechain-diana (testnet) · MIT ·{" "}
        <a href="https://github.com/Automationbot24x7/longhand" target="_blank" rel="noreferrer">Source</a>
      </footer>
    </div>
  );
}
