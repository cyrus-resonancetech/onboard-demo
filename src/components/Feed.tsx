import { useState } from 'react';
import { Heart, MessageCircle, Share2, BookOpen, Bell, ChevronLeft } from 'lucide-react';
import WrappedMoments from './Wrapped/WrappedMoments';

export default function Feed({ onOpenWrapped }: {
  onOpenWrapped?: (period: string, source: string) => void;
}) {
  const [segment, setSegment] = useState<'my_pets' | 'circle'>('my_pets');

  const feedItems = [
    {
      id: 1,
      video: "https://pawcastcam.com/assets/videos/O9DwEmsnIq8.mp4",
      title: "The squirrel standoff.",
      caption: "Luna • Today",
      isNew: true,
      time: "1:54"
    },
    {
      id: 2,
      video: "https://pawcastcam.com/assets/videos/zzXgqMDhlzk.mp4",
      title: "Zoomies specialist ⚡",
      caption: "Miso • Yesterday",
      isNew: false,
      time: "0:45"
    },
    {
      id: 3,
      video: "https://pawcastcam.com/assets/videos/ey3Q1Wh7G48.mp4",
      title: "Snack inspector 🍖",
      caption: "Luna • 2 days ago",
      isNew: false,
      time: "1:12"
    },
    {
      id: 4,
      video: "https://pawcastcam.com/assets/videos/yUfYEX5NesA.mp4",
      title: "Couch Potato 🥔",
      caption: "Luna • 3 days ago",
      isNew: false,
      time: "2:01"
    },
    {
      id: 5,
      video: "https://pawcastcam.com/assets/videos/tSxUvU0oqJM.mp4",
      title: "Neighborhood watch 🐾",
      caption: "Luna • 4 days ago",
      isNew: false,
      time: "0:58"
    },
    {
      id: 6,
      video: "https://pawcastcam.com/assets/videos/mjHadS45mgo.mp4",
      title: "Stick collector 🪵",
      caption: "Luna • 5 days ago",
      isNew: false,
      time: "1:34"
    },
    {
      id: 7,
      video: "https://pawcastcam.com/assets/videos/8jKOFG44MR0.mp4",
      title: "Beach day 🌊",
      caption: "Luna • 6 days ago",
      isNew: false,
      time: "2:15"
    },
    {
      id: 8,
      video: "https://pawcastcam.com/assets/videos/x7B_E3cP6Eg.mp4",
      title: "Mud monster 🐾",
      caption: "Luna • 1 week ago",
      isNew: false,
      time: "1:10"
    },
    {
      id: 9,
      video: "https://pawcastcam.com/assets/videos/jOTMmgS4Hf0.mp4",
      title: "Good boy 🐶",
      caption: "Luna • 1 week ago",
      isNew: false,
      time: "0:30"
    }
  ];

  return (
    <div className="relative h-full w-full bg-black flex flex-col">
      {/* Wrapped loop: the recap banner (when a trigger fired) and the one-time gotcha ask. */}
      {onOpenWrapped && (
        <WrappedMoments
          petName={localStorage.getItem('petName') ?? 'your pet'}
          onOpenWrapped={onOpenWrapped}
        />
      )}

      {/* Top Header */}
      <div className="absolute top-0 left-0 right-0 flex flex-col px-4 pt-12 pb-4 bg-gradient-to-b from-black/60 to-transparent z-20 pointer-events-none">
        
        {/* Debug Restart Button */}
        <div className="flex justify-center mb-4 pointer-events-auto">
          <button 
            onClick={() => {
              localStorage.removeItem('onboardingCompleted');
              localStorage.removeItem('petName');
              localStorage.removeItem('petSpecies');
              window.location.reload();
            }}
            className="bg-brand-fetch text-brand-ink px-4 py-2 rounded-full font-bold text-xs sticker-outline sticker-shadow active:sticker-pressed transition-transform"
          >
            ↺ Restart Onboarding
          </button>
        </div>

        <div className="flex items-center justify-between">
          <button className="w-10 h-10 flex items-center justify-center text-white drop-shadow-md pointer-events-auto transition-transform active:scale-90">
            <ChevronLeft size={28} strokeWidth={2} />
          </button>
          
          <div className="flex bg-black/30 backdrop-blur-md rounded-full p-1 border border-white/10 shadow-sm pointer-events-auto">
          <button 
            onClick={() => setSegment('my_pets')}
            className={`px-5 py-1.5 rounded-full text-sm font-bold transition-colors ${segment === 'my_pets' ? 'bg-white text-black' : 'text-white/70 hover:text-white'}`}
          >
            My Pets
          </button>
          <button 
            onClick={() => setSegment('circle')}
            className={`px-5 py-1.5 rounded-full text-sm font-bold transition-colors ${segment === 'circle' ? 'bg-white text-black' : 'text-white/70 hover:text-white'}`}
          >
            Circle
          </button>
        </div>

        <button className="w-10 h-10 flex items-center justify-center text-white drop-shadow-md pointer-events-auto transition-transform active:scale-90">
          <Bell size={24} strokeWidth={2} />
        </button>
        </div>
      </div>

      {/* Feed List */}
      <div className="flex-1 h-full overflow-y-auto snap-y snap-mandatory no-scrollbar bg-black">
        {feedItems.map((item) => (
          <div key={item.id} className="w-full h-full snap-start snap-always shrink-0 relative">
            
            <video 
              src={item.video} 
              autoPlay
              loop
              muted
              playsInline
              className="absolute inset-0 w-full h-full object-cover"
            />
            
            <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/80 pointer-events-none" />

            {/* Top left info */}
            <div className="absolute top-32 left-5 right-16 z-10 pointer-events-none">
              {item.isNew && (
                <div className="inline-flex items-center text-app-accent text-[11px] font-bold uppercase tracking-wider mb-1 drop-shadow-md">
                  NEW RECAP ✦
                </div>
              )}
              <div className="text-white text-sm font-medium drop-shadow-md">
                {item.caption}
              </div>
            </div>

            {/* Bottom text inside video */}
            <div className="absolute bottom-6 left-5 right-20 z-10 pointer-events-none">
              <h2 className="font-display text-[28px] font-bold text-white drop-shadow-lg leading-tight">
                {item.title}
              </h2>
            </div>

            {/* Right Action Rail */}
            <div className="absolute right-3 bottom-6 flex flex-col items-center space-y-6 z-10">
              <button className="flex flex-col items-center group transition-transform active:scale-90">
                <Heart size={28} className="text-white drop-shadow-md" strokeWidth={1.5} />
              </button>
              
              <button className="flex flex-col items-center group transition-transform active:scale-90">
                <Share2 size={28} className="text-white drop-shadow-md" strokeWidth={1.5} />
              </button>
              
              <button className="flex flex-col items-center group transition-transform active:scale-90">
                <div className="relative">
                  <BookOpen size={28} className="text-white drop-shadow-md" strokeWidth={1.5} />
                  <span className="absolute -bottom-4 left-1/2 -translate-x-1/2 text-[9px] font-bold text-white uppercase tracking-wider drop-shadow-md">Diary</span>
                </div>
              </button>
            </div>

            {/* Duration Badge */}
            <div className="absolute bottom-6 right-5 bg-black/40 backdrop-blur-md px-2 py-1 rounded-md text-app-accent text-[11px] font-bold border border-white/10 z-0 pointer-events-none">
              {item.time}
            </div>
            
          </div>
        ))}
      </div>
    </div>
  );
}
