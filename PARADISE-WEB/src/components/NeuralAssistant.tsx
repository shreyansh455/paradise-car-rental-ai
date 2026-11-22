
import React, { useState, useEffect, useRef } from 'react';
import { API_URL, ApiError, authed } from '../services/auth';
import { Bot, Send, X, Terminal, Sparkles, Loader2, Minimize2, Cpu, Zap } from 'lucide-react';

/** Keyed by the signed-in user in App, so a sign-out starts a fresh, empty chat. */
const ParadiseAssistant: React.FC<{ signedIn?: boolean }> = ({ signedIn = false }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<{ role: 'user' | 'ai' | 'system', text: string }[]>([
    { role: 'system', text: 'CONNECTED TO PARADISE SUPPORT' },
    { role: 'ai', text: 'Hello! I am your Paradise Car Rental assistant. How can I help you today?' }
  ]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  const handleSend = async () => {
    if (!input.trim() || isTyping) return;
    
    const userMessage = input.trim();
    setInput('');
    setMessages(prev => [...prev, { role: 'user', text: userMessage }]);
    setIsTyping(true);

    try {
      // The Paradise API answers (its AI key stays on the server). Signed in, it may read this customer's own bookings.
      const history = [...messages.filter((m) => m.role !== 'system').slice(1), { role: 'user' as const, text: userMessage }]
        .slice(-12)
        .map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text.slice(0, 1000) }));
      let text: string | undefined;
      if (signedIn) {
        // Through the customer's session: the assistant can then look up their own bookings (and nobody else's).
        try {
          text = (await authed<{ reply: string }>('POST', '/v1/assistant/chat', { messages: history })).reply;
        } catch (e) {
          text = e instanceof ApiError ? e.message : undefined;
        }
      } else {
        const res = await fetch(`${API_URL}/v1/assistant/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Paradise-Client': 'web' },
          body: JSON.stringify({ messages: history }),
        });
        const data = (await res.json().catch(() => null)) as { reply?: string; error?: { message?: string } } | null;
        text = res.ok ? data?.reply : data?.error?.message;
      }
      setMessages(prev => [...prev, { role: 'ai', text: text || "Sorry, I couldn't answer that. Please try again." }]);
    } catch (err) {
      setMessages(prev => [...prev, { role: 'ai', text: "Something went wrong. Please check your internet." }]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div className="fixed bottom-10 right-10 z-[100]">
      {!isOpen ? (
        <button 
          onClick={() => setIsOpen(true)}
          className="w-16 h-16 rounded-[1.5rem] bg-white text-black flex items-center justify-center shadow-[0_0_40px_rgba(255,255,255,0.2)] hover:scale-110 hover:-rotate-6 transition-all group"
        >
          <div className="absolute inset-0 rounded-[1.5rem] border border-white animate-ping opacity-10"></div>
          <Bot size={24} />
          <span className="absolute -top-12 right-0 bg-white text-black px-4 py-1.5 rounded-xl text-[8px] font-black uppercase tracking-widest opacity-0 group-hover:opacity-100 transition-all whitespace-nowrap">
            NEED HELP?
          </span>
        </button>
      ) : (
        <div className="w-[450px] h-[650px] glass-slab rounded-[3rem] flex flex-col overflow-hidden animate-in zoom-in-90 slide-in-from-bottom-10 duration-500 shadow-3xl">
          <div className="p-8 bg-white/5 border-b border-white/5 flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500 flex items-center justify-center text-black">
                <Bot size={20} />
              </div>
              <div>
                <p className="text-[10px] font-black text-white uppercase tracking-widest leading-none mb-1">Paradise Support</p>
                <div className="flex items-center gap-2">
                   <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></div>
                   <p className="text-[7px] font-black text-emerald-500 uppercase tracking-widest">Always Online</p>
                </div>
              </div>
            </div>
            <button onClick={() => setIsOpen(false)} className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center text-zinc-500 hover:text-white transition-all">
              <Minimize2 size={18}/>
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-8 space-y-8 font-sans scroll-smooth bg-black/20">
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] p-5 rounded-3xl text-[12px] font-bold tracking-tight leading-relaxed shadow-xl border ${m.role === 'user' ? 'bg-white text-black rounded-tr-none border-white' : m.role === 'system' ? 'bg-zinc-800/50 text-zinc-500 border-zinc-800 w-full text-center py-2 text-[10px]' : 'bg-zinc-900/80 text-white border-zinc-800 rounded-tl-none'}`}>
                  {m.text}
                </div>
              </div>
            ))}
            {isTyping && (
              <div className="flex justify-start">
                <div className="bg-zinc-900 p-4 rounded-3xl flex gap-1 border border-zinc-800">
                  <div className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce"></div>
                  <div className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce [animation-delay:0.2s]"></div>
                  <div className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-bounce [animation-delay:0.4s]"></div>
                </div>
              </div>
            )}
          </div>

          <div className="p-8 border-t border-white/5 bg-black/40">
            <div className="relative flex items-center gap-4">
              <input 
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder="Ask us anything..."
                className="flex-1 bg-black/60 border border-white/5 rounded-2xl px-8 py-5 text-[12px] font-bold text-white outline-none focus:border-amber-500/30 transition-all uppercase tracking-widest"
              />
              <button 
                onClick={handleSend}
                disabled={!input.trim()}
                className="w-16 h-16 rounded-2xl bg-amber-500 flex items-center justify-center text-black shadow-2xl hover:scale-105 active:scale-90 transition-all disabled:opacity-30"
              >
                <Send size={20} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ParadiseAssistant;
