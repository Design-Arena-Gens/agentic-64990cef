"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type AccountStatus = "idle" | "scheduled" | "success" | "error";

type Account = {
  id: string;
  label: string;
  chatId: string;
  status: AccountStatus;
  nextRunAt?: number;
  lastSentAt?: number;
  error?: string;
};

type StoredState = {
  botToken: string;
  message: string;
  accounts: Account[];
};

const STORAGE_KEY = "telegram-agent-state-v1";
const GREETING_DELAY_MS = 10 * 60 * 1000;

const createId = () => crypto.randomUUID();

const formatRelative = (timestamp?: number | null) => {
  if (!timestamp) return "Not scheduled";
  const delta = timestamp - Date.now();
  if (delta <= 0) return "Due now";
  const minutes = Math.floor(delta / (60 * 1000));
  const seconds = Math.floor((delta % (60 * 1000)) / 1000);
  if (minutes === 0) return `${seconds}s remaining`;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s remaining`;
};

const formatTimestamp = (timestamp?: number) => {
  if (!timestamp) return "—";
  return new Date(timestamp).toLocaleString();
};

export default function Home() {
  const [botToken, setBotToken] = useState("");
  const [message, setMessage] = useState("Hi there! Welcome aboard.");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newChatId, setNewChatId] = useState("");
  const [isScheduling, setIsScheduling] = useState(false);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as StoredState;
        setBotToken(parsed.botToken ?? "");
        setMessage(parsed.message ?? "");
        setAccounts(parsed.accounts ?? []);
      } catch (error) {
        console.error("Failed to read stored state", error);
      }
    }
  }, []);

  useEffect(() => {
    const payload: StoredState = { botToken, message, accounts };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  }, [botToken, message, accounts]);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    return () => {
      Object.values(timers.current).forEach(clearTimeout);
    };
  }, []);

  const pendingCount = useMemo(
    () => accounts.filter((account) => account.status === "scheduled").length,
    [accounts]
  );

  const canSchedule = botToken.trim().length > 0 && message.trim().length > 0;

  const addAccount = () => {
    if (!newLabel.trim() || !newChatId.trim()) return;

    const newAccount: Account = {
      id: createId(),
      label: newLabel.trim(),
      chatId: newChatId.trim(),
      status: "idle"
    };

    setAccounts((prev) => [newAccount, ...prev]);
    setNewLabel("");
    setNewChatId("");
  };

  const removeAccount = (id: string) => {
    if (timers.current[id]) {
      clearTimeout(timers.current[id]);
      delete timers.current[id];
    }
    setAccounts((prev) => prev.filter((acc) => acc.id !== id));
  };

  const updateAccount = (id: string, updater: (account: Account) => Account) => {
    setAccounts((prev) => prev.map((acc) => (acc.id === id ? updater(acc) : acc)));
  };

  const sendGreeting = async (account: Account) => {
    const endpoint = `https://api.telegram.org/bot${botToken.trim()}/sendMessage`;
    const payload = {
      chat_id: account.chatId,
      text: message,
      disable_web_page_preview: true
    };

    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      let details = await response.text();
      try {
        const json = JSON.parse(details);
        details = json?.description ?? json?.error ?? details;
      } catch (err) {
        // ignore JSON parse failure
      }
      throw new Error(details || `Failed with status ${response.status}`);
    }
  };

  const scheduleAccount = (account: Account) => {
    if (timers.current[account.id]) {
      clearTimeout(timers.current[account.id]);
    }

    const nextRunAt = Date.now() + GREETING_DELAY_MS;

    updateAccount(account.id, (acc) => ({
      ...acc,
      status: "scheduled",
      nextRunAt,
      error: undefined
    }));

    timers.current[account.id] = setTimeout(async () => {
      try {
        await sendGreeting(account);
        updateAccount(account.id, (acc) => ({
          ...acc,
          status: "success",
          nextRunAt: undefined,
          lastSentAt: Date.now(),
          error: undefined
        }));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        updateAccount(account.id, (acc) => ({
          ...acc,
          status: "error",
          error: message,
          nextRunAt: undefined
        }));
      } finally {
        delete timers.current[account.id];
      }
    }, GREETING_DELAY_MS);
  };

  const scheduleAll = async () => {
    if (!canSchedule) return;
    setIsScheduling(true);
    accounts.forEach((account) => scheduleAccount(account));
    setIsScheduling(false);
  };

  const cancelAll = () => {
    Object.values(timers.current).forEach(clearTimeout);
    timers.current = {};
    setAccounts((prev) =>
      prev.map((acc) => ({
        ...acc,
        status: acc.status === "success" ? "success" : "idle",
        nextRunAt: undefined
      }))
    );
  };

  const sendNow = async (account: Account) => {
    if (!canSchedule) return;
    updateAccount(account.id, (acc) => ({ ...acc, status: "scheduled", nextRunAt: Date.now() }));
    try {
      await sendGreeting(account);
      updateAccount(account.id, (acc) => ({
        ...acc,
        status: "success",
        lastSentAt: Date.now(),
        nextRunAt: undefined,
        error: undefined
      }));
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      updateAccount(account.id, (acc) => ({
        ...acc,
        status: "error",
        error: details,
        nextRunAt: undefined
      }));
    }
  };

  return (
    <main>
      <header className="card">
        <div>
          <h1 className="section-title">Telegram Greeting Agent</h1>
          <p style={{ color: "#475569", margin: "0.35rem 0 0" }}>
            Configure a bot token, list the Telegram chat identifiers you want to nurture, and
            the agent will deliver a greeting ten minutes after activation.
          </p>
        </div>
      </header>

      <section className="card">
        <h2 className="section-title">Bot Credentials</h2>
        <div className="input-row">
          <label>
            Bot API Token
            <input
              type="password"
              value={botToken}
              onChange={(event) => setBotToken(event.target.value)}
              placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
            />
          </label>
          <label>
            Greeting Message
            <textarea
              rows={3}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Hi there! Welcome to our community."
            />
          </label>
        </div>
        <small>
          The page keeps everything local to your browser. Stay on the page or use an automation
          runner to keep timers active.
        </small>
      </section>

      <section className="card">
        <h2 className="section-title">Accounts</h2>
        <div className="input-row">
          <label>
            Friendly label
            <input
              type="text"
              value={newLabel}
              onChange={(event) => setNewLabel(event.target.value)}
              placeholder="Client A"
            />
          </label>
          <label>
            Chat ID / Username
            <input
              type="text"
              value={newChatId}
              onChange={(event) => setNewChatId(event.target.value)}
              placeholder="@username or -1001234567890"
            />
          </label>
        </div>
        <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap" }}>
          <button className="primary" onClick={addAccount} disabled={!newLabel || !newChatId}>
            Add Account
          </button>
          <button className="secondary" onClick={scheduleAll} disabled={!canSchedule || accounts.length === 0}>
            Schedule greetings
          </button>
          <button className="secondary" onClick={cancelAll} disabled={Object.keys(timers.current).length === 0}>
            Cancel pending
          </button>
        </div>
        <div className="account-list">
          {accounts.length === 0 ? (
            <small>No accounts yet. Add one to begin.</small>
          ) : (
            accounts.map((account) => (
              <article key={account.id} className="account-item">
                <div className="account-meta">
                  <strong>{account.label}</strong>
                  <span style={{ color: "#64748b", fontSize: "0.95rem" }}>{account.chatId}</span>
                  <small>
                    Next send: {formatRelative(account.nextRunAt)} · Last sent: {formatTimestamp(account.lastSentAt)}
                  </small>
                  {account.error ? (
                    <small style={{ color: "#dc2626" }}>Error: {account.error}</small>
                  ) : null}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", alignItems: "flex-end" }}>
                  <span
                    className={`status-pill ${
                      account.status === "success"
                        ? "status-success"
                        : account.status === "scheduled"
                        ? "status-pending"
                        : account.status === "error"
                        ? "status-error"
                        : "status-pending"
                    }`}
                  >
                    {account.status === "idle" && "Idle"}
                    {account.status === "scheduled" && "Scheduled"}
                    {account.status === "success" && "Delivered"}
                    {account.status === "error" && "Error"}
                  </span>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <button className="secondary" onClick={() => sendNow(account)} disabled={!canSchedule}>
                      Send now
                    </button>
                    <button className="secondary" onClick={() => scheduleAccount(account)} disabled={!canSchedule}>
                      Retry 10m
                    </button>
                    <button className="secondary" onClick={() => removeAccount(account.id)}>
                      Remove
                    </button>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>
      </section>

      <section className="card">
        <h2 className="section-title">Agent Activity</h2>
        <div className="status-grid">
          <div className="status-card">
            <span className="tag">Pending</span>
            <strong style={{ fontSize: "1.75rem" }}>{pendingCount}</strong>
            <small>Active timers still counting down to send.</small>
          </div>
          <div className="status-card">
            <span className="tag">Total accounts</span>
            <strong style={{ fontSize: "1.75rem" }}>{accounts.length}</strong>
            <small>Includes idle, scheduled, delivered, and error states.</small>
          </div>
          <div className="status-card">
            <span className="tag">Current time</span>
            <strong style={{ fontSize: "1.1rem" }}>{new Date(now).toLocaleTimeString()}</strong>
            <small>Timestamp updates every second for countdown accuracy.</small>
          </div>
        </div>
      </section>
    </main>
  );
}
