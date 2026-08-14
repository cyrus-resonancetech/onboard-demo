import { useState, useRef, useEffect } from 'react';
import { Dog, Cat, Bird } from 'lucide-react';

interface S1Props {
  onContinue: (name: string, species: string) => void;
}

export default function S1NameCapture({ onContinue }: S1Props) {
  const [name, setName] = useState('');
  const [species, setSpecies] = useState('dog');
  const [isTransitioning, setIsTransitioning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Focus automatically on entry
    inputRef.current?.focus();
  }, []);

  const isValid = name.trim().length > 0;

  const handleContinue = () => {
    if (isValid) {
      setIsTransitioning(true);
      setTimeout(() => {
        onContinue(name.trim(), species);
      }, 350); // Match transition out 350ms
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      handleContinue();
    }
  };

  const headline = isValid ? `Who are we making this for?` : "Who are we making this for?";
  // Actually the spec says optionally updates live to include the name. Let's do:
  // "Let's make something for Max" or similar if we want.
  // We'll just stick to "Who are we making this for?" as primary and maybe sub headline, or just change it:
  const displayHeadline = isValid ? `Making this for ${name.trim()}` : "Who are we making this for?";

  return (
    <div className={`absolute inset-0 bg-brand-cream flex flex-col px-5 transition-transform duration-[350ms] ease-out ${isTransitioning ? '-translate-x-full' : 'translate-x-0'}`}>
      
      <div className="flex-1 flex flex-col items-center pt-[12vh]">
        
        {/* Icon (Sticker Graphic) */}
        <div className="w-28 h-28 bg-brand-fetch rounded-full flex items-center justify-center mb-8 sticker-outline sticker-shadow -rotate-6">
          <Dog className="text-brand-ink w-14 h-14" strokeWidth={2.5} />
        </div>

        {/* Headline */}
        <h1 className="font-paw-display text-[34px] font-bold text-brand-ink text-center mb-10 h-10 transition-all tracking-[-0.015em] leading-[1.05]">
          {displayHeadline}
        </h1>

        {/* Text Field */}
        <input
          ref={inputRef}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value.slice(0, 24))} // 24 char cap
          onKeyDown={handleKeyDown}
          placeholder="Your pet's name"
          className="w-full text-center text-[28px] font-bold text-brand-ink font-paw-body bg-brand-cream-sunk border-[2.5px] border-brand-ink rounded-[20px] py-4 outline-none placeholder:text-brand-ink/30 mb-2 focus:ring-[3px] focus:ring-brand-fetch focus:ring-offset-2 focus:ring-offset-brand-cream"
        />

        {/* Character Count */}
        <div className="h-4 mb-10 w-full">
          {name.length >= 20 && (
            <div className="text-xs font-paw-body text-brand-ink-60 text-right pr-4 animate-fade-in">
              {name.length} / 24
            </div>
          )}
        </div>

        {/* Species Chips */}
        <div className="flex items-center justify-center space-x-3 w-full">
          {(['dog', 'cat', 'other'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setSpecies(s)}
              className={`px-6 py-3 rounded-full font-bold font-paw-body text-sm transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] flex items-center justify-center space-x-2 sticker-outline ${
                species === s 
                  ? 'bg-brand-fetch text-brand-ink sticker-shadow active:sticker-pressed scale-105' 
                  : 'bg-brand-cream text-brand-ink active:scale-95'
              }`}
            >
              {s === 'dog' && <Dog size={18} strokeWidth={2.5} />}
              {s === 'cat' && <Cat size={18} strokeWidth={2.5} />}
              {s === 'other' && <Bird size={18} strokeWidth={2.5} />}
              <span className="capitalize">{s}</span>
            </button>
          ))}
        </div>

      </div>

      {/* Primary Button */}
      <div className="pb-8">
        <button
          onClick={handleContinue}
          disabled={!isValid}
          className={`w-full py-4 rounded-full font-bold font-paw-body text-[17px] transition-all duration-[260ms] ease-[cubic-bezier(0.34,1.56,0.64,1)] sticker-outline ${
            isValid 
              ? 'bg-brand-fetch text-brand-ink sticker-shadow active:sticker-pressed' 
              : 'bg-brand-ink-12 text-brand-ink-60 pointer-events-none'
          }`}
        >
          Continue
        </button>
      </div>

    </div>
  );
}
