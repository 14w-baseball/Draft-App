import React from 'react';
import { LayoutGrid, Users } from 'lucide-react';

interface MobileBottomNavProps {
  activeTab: 'board' | 'pool';
  setActiveTab: (tab: 'board' | 'pool') => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({ activeTab, setActiveTab }) => {
  return (
    <div className="md:hidden fixed bottom-0 left-0 right-0 bg-slate-950 border-t border-slate-800 h-14 flex items-center justify-around z-50">
      {/* Tab 1: Draft Board */}
      <button 
        onClick={() => setActiveTab('board')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-1 transition-all ${
          activeTab === 'board' 
            ? 'text-blue-500 bg-slate-900/40 border-t-2 border-blue-500' 
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <LayoutGrid className="w-5 h-5" />
        <span className="text-[10px] font-black uppercase tracking-widest">Draft Board</span>
      </button>

      {/* Tab 2: Player Pool */}
      <button 
        onClick={() => setActiveTab('pool')}
        className={`flex-1 h-full flex flex-col items-center justify-center gap-1 transition-all ${
          activeTab === 'pool' 
            ? 'text-blue-500 bg-slate-900/40 border-t-2 border-blue-500' 
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <Users className="w-5 h-5" />
        <span className="text-[10px] font-black uppercase tracking-widest">Player Pool</span>
      </button>
    </div>
  );
};
