"use client";
import React, { useEffect, useRef, useState, useCallback } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { useRouter } from "next/router";
import { auth } from "../firebase/clientApp";
import { onAuthStateChanged, signOut } from "firebase/auth";
import toast from "react-hot-toast";
import {
  getUserProfile,
  createThread,
  getRecentThreads,
  getThreadMessages,
  appendThreadMessage,
  keepOnlyLastNThreads,
  touchThread,
  deleteThread,
} from "../lib/firestoreHelpers";



// Simple markdown renderer without external dependencies
function SimpleMarkdownRenderer({ text }) {
  if (!text) return null;

  const lines = text.split("\n");
  return lines.map((line, index) => {
    if (line.trim() === "") return <br key={index} />;

    let content = line;
    const boldRegex = /\*\*(.*?)\*\*/g;
    const parts = [];
    let lastIndex = 0;
    let match;

    while ((match = boldRegex.exec(content)) !== null) {
      if (match.index > lastIndex) {
        parts.push(
          <span key={`${index}-${lastIndex}`}>
            {content.substring(lastIndex, match.index)}
          </span>
        );
      }
      parts.push(
        <strong key={`${index}-bold-${match.index}`}>{match[1]}</strong>
      );
      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < content.length) {
      parts.push(
        <span key={`${index}-remaining`}>{content.substring(lastIndex)}</span>
      );
    }

    if (parts.length === 0) {
      parts.push(<span key={`${index}-plain`}>{content}</span>);
    }

    return (
      <div key={index} className="mb-1 last:mb-0">
        {parts}
        {index < lines.length - 1 && <br />}
      </div>
    );
  });
}

function formatAIResponse(text) {
  if (!text) return "";
  let cleaned = text.trim();

  if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
    try {
      const json = JSON.parse(cleaned);
      cleaned =
        json.generated_text ||
        json.response ||
        json.answer ||
        json.output ||
        json.text ||
        json.message ||
        JSON.stringify(json);
    } catch {}
  }

  cleaned = cleaned.replace(/^"|"$/g, "");
  cleaned = cleaned.replace(/\\n/g, "\n");
  cleaned = cleaned.replace(/\\"/g, '"');
  cleaned = cleaned.replace(/\\t/g, "  ");

  return cleaned;
}

export default function ChatPage() {
  const router = useRouter();
  const { model, public: isPublic } = router.query;

  const modelConfigs = {
    ece: { url: "https://tiyupi-ece-ece-api.hf.space/generate", token: "" },
    nav: { url: "https://tiyupi-ece-somi-cali.hf.space/chat", token: "" },
    info: { url: "https://tiyupi-ece-hitupi.hf.space/chat", token: "" },
  };

  const modelKey = model || "ece";
  const selectedModel = modelConfigs[modelKey] || {};
  const isPublicAccess = isPublic === "true";

  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [nickname, setNickname] = useState("");
  const [realName, setRealName] = useState("");
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [shiftActive, setShiftActive] = useState(false);
  const endRef = useRef();

  const [sidebarOpen, setSidebarOpen] = useState(true);

const [recentThreads, setRecentThreads] = useState([]);
const [threadId, setThreadId] = useState(null);
const [thinking, setThinking] = useState(false);

const [guestThreads, setGuestThreads] = useState([]);
const [guestThreadId, setGuestThreadId] = useState(null);
 

  // ✅ SHARE / QR STATE (added)
  const [shareId, setShareId] = useState(null);
  const [shareOpen, setShareOpen] = useState(false);


  const GUEST_KEY = `guest_threads_${modelKey}`;
  function loadGuestThreads() {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
 }
 function saveGuestThreads(threads) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(threads.slice(0, 3)));
  } catch {}
 }


  /* AUTH */
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      if (isPublicAccess && !u) {
        setUser(null);
        setNickname("Guest");
        setRealName("Guest");
        
        const threads = loadGuestThreads();
        setGuestThreads(threads);
        
        setGuestThreadId(null);
        setMessages([]);
        
        setLoading(false);
        return;
      }

      if (!isPublicAccess && !u) {
        router.replace("/login");
        return;
      }

      setUser(u);

      try {
        if (u) {
          const profile = await getUserProfile(u.uid);
          const name =
            profile?.name ||
            u.displayName ||
            profile?.nickname ||
            u.email?.split("@")[0] ||
            "User";
          setRealName(name);

          const nick =
            profile?.nickname ||
            profile?.name ||
            u.displayName ||
            u.email?.split("@")[0] ||
            "User";
          setNickname(nick);

          const recents = await getRecentThreads(u.uid, modelKey, 3);
          setRecentThreads(recents);
          
          if (recents.length > 0) {
            // show recents in sidebar, but start blank (unsaved)
            setThreadId(null);
            setMessages([]);
          } else {
            // No saved recents yet; start with a blank unsaved chat
            setThreadId(null);
            setMessages([]);
            setRecentThreads([]);
          }
        }
      } catch {}

      setLoading(false);
    });

    return () => unsub();
  }, [router, modelKey, isPublicAccess]);

  
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  /* SEND MESSAGE */
  async function handleSend(e) {
  e.preventDefault();
  const trimmed = input.trim();
  if (!trimmed) return;

  const userMsg = { role: "user", content: trimmed };
  const updatedMessages = [...messages, userMsg];
  setMessages(updatedMessages);
  setInput("");
  setSending(true);
  setThinking(true);

  toast.loading("Sending...", { id: "send" });

  let activeThreadId = threadId;

if (user && !isPublicAccess && !activeThreadId) {
  activeThreadId = await createThread(user.uid, modelKey);
  setThreadId(activeThreadId);
}

  try {
    // Save user message (logged-in thread)
    if (user && !isPublicAccess && activeThreadId) {
      await appendThreadMessage(user.uid, modelKey, activeThreadId, userMsg);
    }

    // Model unavailable
    if (!selectedModel.url) {
      const errorMsg = { role: "assistant", content: "Model unavailable." };
      setMessages([...updatedMessages, errorMsg]);

      if (user && !isPublicAccess && activeThreadId) {
        await appendThreadMessage(user.uid, modelKey, activeThreadId, errorMsg);
      }

      toast.dismiss("send");
      setThinking(false);
      setSending(false);
      return;
    }

    const requestOptions = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    };

    const requestFormats = [
      {
        inputs: trimmed,
        parameters: { max_new_tokens: 500, temperature: 0.7 },
      },
      { query: trimmed, max_new_tokens: 500, temperature: 0.7 },
      { input: trimmed, max_length: 500, temperature: 0.7 },
    ];

    let reply = "";
    let lastError = null;

    // ✅ GLOBAL 60-second timeout across ALL attempts
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);

    for (let i = 0; i < requestFormats.length; i++) {
      try {
        requestOptions.body = JSON.stringify(requestFormats[i]);

        const res = await fetch(selectedModel.url, {
          ...requestOptions,
          signal: controller.signal,
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const raw = await res.text();
        reply = formatAIResponse(raw);

        if (reply && reply !== "{}") break;
      } catch (err) {
        lastError = err;
        if (err.name === "AbortError") break; // stop immediately on timeout
      }
    }

    clearTimeout(timeoutId);

    if (!reply && lastError) throw lastError;
    if (!reply) throw new Error("No response");

    reply = reply.trim();
    const aiMsg = { role: "assistant", content: reply };

    const finalMessages = [...updatedMessages, aiMsg];
    setMessages(finalMessages);

    // Logged-in: save assistant reply (DO NOT refresh recents here)
if (user && !isPublicAccess && activeThreadId) {
  await appendThreadMessage(user.uid, modelKey, activeThreadId, aiMsg);
}


    toast.success("Reply received", { id: "send" });
  } catch (err) {
    const errorMsg = {
      role: "assistant",
      content:
        err.name === "AbortError"
          ? "⚠️ No response after 1 minute. Please try again."
          : `**Error:** ${err.message}`,
    };

    setMessages([...messages, userMsg, errorMsg]);
    toast.error("Send failed", { id: "send" });
  }

  setThinking(false);
  setSending(false);
}

const handleClearRecents = async () => {
  if (user && !isPublicAccess) {
    // delete all Firestore threads (UI only version first)
    for (const t of recentThreads) {
      await deleteThread(user.uid, modelKey, t.id);
    }

    setRecentThreads([]);
  } else {
    // guest mode
    setGuestThreads([]);
    localStorage.removeItem(GUEST_KEY);
  }
};


const handleDeleteRecent = async (threadIdToDelete) => {
  if (user && !isPublicAccess) {
    await deleteThread(user.uid, modelKey, threadIdToDelete);

    const updated = recentThreads.filter((t) => t.id !== threadIdToDelete);
    setRecentThreads(updated);
  } else {
    const updated = guestThreads.filter((t) => t.id !== threadIdToDelete);
    setGuestThreads(updated);
    saveGuestThreads(updated);
  }
};


  async function handleNewChat() {
  const hasRealConversation = messages.some((m) => m.role === "user" && m.content?.trim());

  if (user && !isPublicAccess) {
    // ================================
    // LOGGED-IN MODE
    // ================================

    // ✅ Only finalize/store if there's a real convo
    if (hasRealConversation) {
  let currentId = threadId;

  if (!currentId) {
    currentId = await createThread(user.uid, modelKey);

    for (const msg of messages) {
      await appendThreadMessage(user.uid, modelKey, currentId, msg);
    }
  }

  // ✅ safety check
  if (!currentId || !hasRealConversation) return;

  // ✅ prevent duplicate recents
  const alreadyExists = recentThreads.some((t) => t.id === currentId);

  if (!alreadyExists) {
    await touchThread(user.uid, modelKey, currentId);
  }

  await keepOnlyLastNThreads(user.uid, modelKey, 3);

  const recents = await getRecentThreads(user.uid, modelKey, 3);
  setRecentThreads(recents);
}

    // Start a NEW blank unsaved chat
    setThreadId(null);
    setMessages([]);

  } else {
    // ================================
    // GUEST MODE
    // ================================

    // ✅ Only save if real convo exists
    if (hasRealConversation) {
      const firstUserMsg = messages.find((m) => m.role === "user" && m.content?.trim());

      const newThread = {
        id: Date.now().toString(),
        title: (firstUserMsg?.content || "New Chat").slice(0, 30),
        messages: messages,
        updatedAt: Date.now(),
      };

      const updated = [newThread, ...guestThreads]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 3);

      setGuestThreads(updated);
      saveGuestThreads(updated);
    }

    // Start fresh blank guest chat
    setGuestThreadId(null);
    setMessages([]);
  }

  setShareId(null);
  setShareOpen(false);
}

  function handleSignOut() {
    signOut(auth).then(() => router.push("/login"));
  }

  // NEW: Handle sign in redirect
  function handleSignIn() {
    router.push("/login");
  }

  // ✅ Generate QR (added)
  async function handleGenerateQR() {
    try {
      if (!messages || messages.length === 0) {
        toast.error("No conversation to share yet.");
        return;
      }

      toast.loading("Generating QR...", { id: "share" });

      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelKey,
          createdAt: Date.now(),
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.id) throw new Error("No share id returned.");

      setShareId(data.id);
      setShareOpen(true);

      toast.success("QR ready!", { id: "share" });
    } catch (e) {
      toast.error(`Failed: ${e.message}`, { id: "share" });
    }
  }

  if (loading)
    return (
      <div className="h-screen flex items-center justify-center text-xl">
        Loading…
      </div>
    );

  const headerHeight = 48;
  const footerHeight = 32;
  const sidebarWidth = 224;
  const keyboardHeight = 280;
  const inputBarHeight = 60;
  const keyboardPadding = 4; // REDUCED FROM 8 TO 4

  const shareUrl =
    shareId && typeof window !== "undefined"
      ? `${window.location.origin}/share/${shareId}`
      : "";
  
  const recentsToShow =user && !isPublicAccess ? recentThreads : guestThreads;
   
  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-cover bg-center"
      style={{ backgroundImage: "url('/bg.png')" }}
    >
      <div className="absolute inset-0 bg-[rgba(245,245,245,0.18)] backdrop-blur-sm" />

      {/* HEADER */}
      <header
        className="fixed top-0 left-0 right-0 z-50 bg-black/30 text-white py-1.5 px-4 flex justify-between items-center shadow-sm"
        style={{ height: `${headerHeight}px` }}
      >
        <div className="flex items-center gap-2">
          <img src="/tuplogo.png" alt="TUP Logo" className="h-7 w-7" />
          <h1 className="text-xs md:text-sm font-bold">
            TECHNOLOGICAL UNIVERSITY OF THE PHILIPPINES
          </h1>
        </div>

        {/* Sign In/Out stays in header (unchanged) */}
        <button
          onClick={user ? handleSignOut : handleSignIn}
          className="bg-[#faa029] text-black font-semibold px-5 py-2 rounded-full shadow"
        >
          {user ? "Sign Out" : "Sign In"}
        </button>
      </header>

      {/* FOOTER */}
      <footer
        className="fixed bottom-0 left-0 right-0 z-50 bg-black/30 text-center py-1 text-white text-xs"
        style={{ height: `${footerHeight}px` }}
      >
        Designed by: Electronics Engineering Department
      </footer>


      {/* MAIN */}
      <div className="flex h-full relative z-10">
        {/* SIDEBAR */}
        <div
          className="fixed bg-[#aa3636] text-white shadow-xl flex flex-col px-4 py-3 transition-transform duration-300"
          style={{
            top: headerHeight,
            bottom: footerHeight,
            width: sidebarWidth,
            transform: sidebarOpen ? "translateX(0)" : `translateX(-100%)`,
            zIndex: 60,
          }}
        >
          {/* BACK BUTTON */}
          <button
            onClick={() => router.push(user ? "/models" : "/")}
            className="flex items-center gap-1 text-[#faa029] transition mb-3"
          >
            <span className="text-xl">←</span>
            <span className="text-sm font-semibold">
              {user ? "Back to Menu" : "Back to Home"}
            </span>
          </button>

          {/* "+ NEW CHAT" */}
          <button
            onClick={handleNewChat}
            className="w-full bg-white text-[#aa3636] font-bold py-1 rounded-full shadow mb-6 text-sm"
            style={{ marginTop: "-4px" }}
          >
            + New Chat
          </button>

          <p className="text-sm opacity-80 mb-3">Recents</p>
          <div className="h-[1px] bg-white/40 mb-4"></div>
          
          <div className="flex flex-col gap-2 overflow-y-auto">
  {recentsToShow.map((t) => (
    <div
      key={t.id}
      className="flex items-center justify-between bg-white/10 hover:bg-white/20 px-2 py-2 rounded"
    >
      {/* THREAD BUTTON */}
      <button
        className="text-left text-xs flex-1"
        onClick={async () => {
          if (user && !isPublicAccess) {
            setThreadId(t.id);
            const msgs = await getThreadMessages(user.uid, modelKey, t.id);
            setMessages(msgs.map((m) => ({ role: m.role, content: m.content })));
          } else {
            setGuestThreadId(t.id);
            setMessages(t.messages || []);
          }
        }}
      >
        {t.title || "Chat"}
      </button>

      {/* ❌ DELETE BUTTON */}
      <button
        onClick={() => handleDeleteRecent(t.id)}
        className="text-red-300 hover:text-red-500 text-xs px-2"
      >
        ✕
      </button>
    </div>
  ))}
</div>


          {/* USER INFO */}
          <div className="mt-auto flex items-center gap-3 border-t border-white/30 pt-4">
            <div className="h-10 w-10 bg-white/20 rounded-full flex items-center justify-center">
              <img src="/tupi-logo.png" className="h-8 w-8 rounded-full" />
            </div>
            <div>
              <p className="text-sm font-bold">{realName}</p>
              <p className="text-xs opacity-80">
                {user ? "Logged In" : "Guest Mode"}
              </p>
            </div>
          </div>
        </div>

        {/* SIDEBAR TOGGLE */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="fixed bg-[#aa3636] text-white px-2 py-3 rounded-r-full shadow transition-all duration-300"
          style={{
            top: `calc(${headerHeight}px + 30%)`,
            left: sidebarOpen ? `${sidebarWidth}px` : "0px",
            transform: "translateY(-50%)",
            zIndex: 70,
          }}
        >
          {sidebarOpen ? "◀" : "▶"}
        </button>

        {/* CHAT AREA */}
        <div
          className={`flex-1 relative transition-all duration-300 ${
            sidebarOpen ? `ml-[224px]` : "ml-0"
          }`}
          style={{
            marginTop: `${headerHeight}px`,
            marginBottom: `${footerHeight}px`,
            transition: "margin-bottom 0.3s ease-in-out",
          }}
        >
          {/* ✅ Generate QR button inside chat area (added) */}
          {/* ✅ Chat Top Bar (QR button) — prevents overlap */}
          <div className="px-6 pt-3 flex justify-end">
          <button
          onClick={handleGenerateQR}
          disabled={messages.length === 0}
          className={`px-4 py-2 rounded-full shadow font-semibold text-xs ${
            messages.length === 0
            ? "bg-white/50 text-gray-700"
            : "bg-white/90 text-black"
          }`}
          title={
            messages.length === 0
            ? "Start a conversation first"
            : "Generate QR for this conversation"
          }
          >
            Generate QR
            </button>
          </div>

          {/* MESSAGES */}
          <div
            className="absolute inset-0 px-6 overflow-y-auto flex flex-col"
            style={{
              top: "52px",
              paddingTop: "6px",
              paddingBottom: `${inputBarHeight}px`,
            }}
          >
            {messages.length === 0 ? (
              <div className="flex-1 flex justify-center items-center text-center text-sm font-bold text-[#aa3636]">
                Hello, {nickname}!
              </div>
            ) : (
              messages.map((msg, i) => (
                <div
                  key={i}
                  className={`mb-4 w-full ${
                    msg.role === "user" ? "text-right" : "text-left"
                  }`}
                >
                  <div
                    className={`inline-block px-4 py-3 rounded-2xl shadow-lg text-sm max-w-[85%] ${
                      msg.role === "user"
                        ? "bg-[#aa3636] text-white"
                        : "bg-white text-black border border-gray-200"
                    }`}
                    style={{
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      overflowWrap: "break-word",
                    }}
                  >
                    {msg.role === "user" ? (
                      <div className="whitespace-pre-wrap break-words">
                        {msg.content}
                      </div>
                    ) : (
                      <SimpleMarkdownRenderer text={msg.content} />
                    )}
                  </div>
                </div>
              ))
            )}

            {thinking && (
              <div className="mb-4 w-full text-left">
                <div className="inline-block px-4 py-3 rounded-2xl shadow-lg text-sm max-w-[85%] bg-white text-black border border-gray-200">
                  <span className="dot">.</span>
                  <span className="dot">.</span>
                  <span className="dot">.</span>
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* ✅ QR MODAL (added) */}
          {shareOpen && shareId && (
            <div className="fixed inset-0 z-[90] flex items-center justify-center">
              <div
                className="absolute inset-0 bg-black/50"
                onClick={() => setShareOpen(false)}
              />
              <div className="relative bg-white rounded-2xl shadow-2xl border p-5 w-[320px] max-w-[90vw]">
                <p className="text-sm font-bold text-center mb-1">
                  Scan to view on phone
                </p>
                <p className="text-xs text-gray-600 text-center mb-3">
                  This opens a document-style page that can be saved as PDF.
                </p>

                <div className="flex justify-center">
                  <QRCodeCanvas value={shareUrl} size={220} includeMargin={true} />
                </div>

                <div className="mt-4 flex gap-2">
                  <button
                    className="flex-1 bg-[#aa3636] text-white text-xs font-semibold py-2 rounded-xl"
                    onClick={() => {
                      if (!shareUrl) return;
                      navigator.clipboard?.writeText(shareUrl);
                      toast.success("Link copied!");
                    }}
                  >
                    Copy Link
                  </button>

                  <button
                    className="flex-1 bg-gray-200 text-xs font-semibold py-2 rounded-xl"
                    onClick={() => setShareOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* INPUT BAR */}
          <form
            onSubmit={handleSend}
            className={`fixed left-0 z-50 flex items-center justify-center gap-3 transition-all duration-300 ${
              sidebarOpen
                ? "ml-[224px] w-[calc(100%-14rem)] px-6"
                : "ml-0 w-full px-6"
            }`}
            style={{
              bottom: `${footerHeight + 8}px`,
              transition: "bottom 0.3s ease-in-out",
            }}
          >
            <input
  value={input}
  onChange={(e) => setInput(e.target.value)}
  placeholder={`Ask ${modelKey.toUpperCase()}...`}
  className="w-full py-3 px-5 rounded-full bg-white/95 outline-none border border-gray-300 shadow-sm text-sm focus:border-[#aa3636] focus:ring-1 focus:ring-[#aa3636] transition"
  disabled={sending}
/>
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="bg-[#aa3636] text-white px-5 py-3 rounded-full text-sm shadow"
            >
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
