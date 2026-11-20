
import React, { useState } from 'react';
import { GoogleGenAI } from "@google/genai";
import { Sparkles, Image as ImageIcon, Download, Loader2, Info, LayoutGrid } from 'lucide-react';

const CreativeStudio: React.FC = () => {
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<'1:1' | '16:9' | '9:16' | '4:3' | '3:4'>('1:1');
  const [generating, setGenerating] = useState(false);
  const [resultImages, setResultImages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!prompt.trim()) return;

    // Check for API key presence as Imagen 4.0 typically requires billing-enabled projects
    const hasKey = await (window as any).aistudio.hasSelectedApiKey();
    if (!hasKey) {
      await (window as any).aistudio.openSelectKey();
    }

    setGenerating(true);
    setError(null);
    setResultImages([]);

    try {
      // Re-initialize to ensure latest API key is used
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      
      const response = await ai.models.generateImages({
        model: 'imagen-4.0-generate-001',
        prompt: prompt,
        config: {
          numberOfImages: 4,
          aspectRatio: aspectRatio,
          outputMimeType: 'image/jpeg',
        },
      });

      if (response.generatedImages && response.generatedImages.length > 0) {
        const urls = response.generatedImages.map(img => 
          `data:image/jpeg;base64,${img.image.imageBytes}`
        );
        setResultImages(urls);
      } else {
        throw new Error("Neural synthesis returned empty payload.");
      }
    } catch (err: any) {
      console.error("Creative Studio Error:", err);
      if (err.message?.includes("Requested entity was not found") || err.message?.includes("API key")) {
        setError("API Auth Failure. Re-select project with active billing.");
        await (window as any).aistudio.openSelectKey();
      } else {
        setError("Synthesis failed. Check connectivity or prompt safety guidelines.");
      }
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="min-h-screen pt-32 pb-40 px-6 relative bg-[#020205]">
      <div className="max-w-[1200px] mx-auto">
        <header className="mb-12 border-b border-white/10 pb-10">
          <div className="flex items-center gap-4 mb-4">
            <div className="p-3 bg-amber-500/20 border border-amber-500/30 rounded-2xl text-amber-500 shadow-[0_0_20px_rgba(245,158,11,0.2)]">
              <Sparkles size={28} />
            </div>
            <h1 className="text-4xl md:text-5xl font-[900] text-white tracking-tighter uppercase leading-none">Creative Studio</h1>
          </div>
          <p className="text-[10px] text-zinc-500 font-black uppercase tracking-[0.4em] flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Imagen 4.0 Neural Matrix // Quad-Unit Synthesis
          </p>
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          {/* Controls */}
          <div className="lg:col-span-4 space-y-6">
            <div className="glass-slab !rounded-[2.5rem] p-8 space-y-8">
              <div className="space-y-4">
                <label className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.3em] block ml-2">Visual Descriptor</label>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="Describe your unit (e.g., 'A red Mahindra Thar Roxx in a futuristic city, cinematic, 8k')..."
                  className="w-full h-44 bg-black/60 border border-white/5 rounded-2xl p-5 text-white text-sm font-medium resize-none focus:border-amber-500/40 transition-all outline-none custom-scrollbar"
                />
              </div>

              <div className="space-y-4">
                <label className="text-[10px] font-black text-zinc-500 uppercase tracking-[0.3em] block ml-2">Frame Geometry</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['1:1', '16:9', '9:16', '4:3', '3:4'] as const).map((ratio) => (
                    <button
                      key={ratio}
                      onClick={() => setAspectRatio(ratio)}
                      className={`py-3 rounded-xl text-[10px] font-black border transition-all ${aspectRatio === ratio ? 'bg-amber-500 border-amber-400 text-black shadow-lg' : 'border-white/5 text-zinc-600 hover:text-white hover:bg-white/5'}`}
                    >
                      {ratio}
                    </button>
                  ))}
                </div>
              </div>

              <button
                onClick={handleGenerate}
                disabled={generating || !prompt.trim()}
                className="neon-btn w-full h-16 flex items-center justify-center gap-4 disabled:opacity-30 disabled:cursor-not-allowed group !rounded-2xl"
              >
                {generating ? (
                  <Loader2 size={24} className="animate-spin" />
                ) : (
                  <>
                    <LayoutGrid size={20} />
                    GENERATE 4 UNITS
                  </>
                )}
              </button>

              <div className="p-5 bg-white/5 border border-white/5 rounded-2xl flex gap-4">
                <Info size={16} className="text-amber-500 shrink-0 mt-0.5" />
                <p className="text-[8px] text-zinc-500 leading-relaxed font-black uppercase tracking-widest">
                  Each session synthesizes four distinct units. High-fidelity results may take a few seconds to process.
                </p>
              </div>
            </div>
          </div>

          {/* Result Display */}
          <div className="lg:col-span-8">
            <div className={`glass-slab !rounded-[3rem] min-h-[600px] flex flex-col items-center justify-center relative overflow-hidden bg-black/60 border border-white/5 p-6 shadow-3xl`}>
              {generating ? (
                <div className="flex flex-col items-center gap-8 text-center">
                  <div className="relative">
                    <div className="w-24 h-24 bg-amber-500/10 rounded-full flex items-center justify-center border border-amber-500/20">
                      <Loader2 size={48} className="text-amber-500 animate-spin" />
                    </div>
                    <div className="absolute inset-0 rounded-full border-2 border-amber-500/20 animate-ping"></div>
                  </div>
                  <div>
                    <p className="text-2xl font-black text-white mb-3 uppercase tracking-tighter">Generating 4 units of visual data</p>
                    <div className="flex items-center justify-center gap-4">
                       <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce"></span>
                       <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce [animation-delay:0.2s]"></span>
                       <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-bounce [animation-delay:0.4s]"></span>
                    </div>
                  </div>
                </div>
              ) : resultImages.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 w-full h-full animate-in fade-in duration-700">
                  {resultImages.map((img, idx) => (
                    <div key={idx} className="relative group aspect-square rounded-[2rem] overflow-hidden border border-white/5 bg-zinc-900 shadow-2xl">
                      <img 
                        src={img} 
                        alt={`Unit Variant ${idx + 1}`} 
                        className="w-full h-full object-cover transition-all duration-[1.5s] group-hover:scale-110"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-all flex items-end justify-between p-6">
                        <span className="text-[10px] font-black text-white uppercase tracking-widest">VARIANT_0{idx + 1}</span>
                        <button 
                          onClick={() => {
                            const link = document.createElement('a');
                            link.href = img;
                            link.download = `paradise-unit-${Date.now()}-${idx+1}.jpg`;
                            link.click();
                          }}
                          className="bg-white text-black p-3.5 rounded-xl hover:bg-amber-500 hover:scale-110 transition-all shadow-xl"
                        >
                          <Download size={18} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-8 opacity-20">
                  <div className="w-32 h-32 rounded-full border-2 border-dashed border-white/30 flex items-center justify-center">
                     <ImageIcon size={64} strokeWidth={1} />
                  </div>
                  <div className="text-center">
                    <p className="text-[10px] font-black uppercase tracking-[0.5em] text-zinc-400">Station Idle: Awaiting Dispatch</p>
                    <p className="text-[8px] font-bold uppercase tracking-widest text-zinc-600 mt-2">Enter descriptor to initiate synthesis</p>
                  </div>
                </div>
              )}

              {error && (
                <div className="absolute bottom-10 left-1/2 -translate-x-1/2 glass-slab !bg-rose-500 border-none text-white px-10 py-4 rounded-full text-[10px] font-black uppercase tracking-widest shadow-2xl animate-in slide-in-from-bottom-5">
                  {error}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      
      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 4px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: rgba(255, 255, 255, 0.02);
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: rgba(255, 255, 255, 0.1);
          border-radius: 10px;
        }
      `}</style>
    </div>
  );
};

// Fixed error: Added missing default export
export default CreativeStudio;
