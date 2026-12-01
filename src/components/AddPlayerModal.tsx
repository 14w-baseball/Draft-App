import { motion, AnimatePresence } from 'motion/react';
import { UserPlus, X } from 'lucide-react';

import { ManualPlayerInput } from '../hooks/useDraftActions';

interface AddPlayerModalProps {
  showAddPlayerModal: boolean;
  setShowAddPlayerModal: (val: boolean) => void;
  addManualPlayer: (data: ManualPlayerInput) => void;
  division: string;
}

export function AddPlayerModal({
  showAddPlayerModal,
  setShowAddPlayerModal,
  addManualPlayer,
  division
}: AddPlayerModalProps) {
  return (
    <AnimatePresence>
      {showAddPlayerModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-slate-900/60 backdrop-blur-md">
          <motion.div 
            initial={{ opacity: 0, scale: 0.95, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 20 }}
            className="w-full max-w-sm bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 flex flex-col max-h-[80vh]"
          >
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-blue-100 flex items-center justify-center">
                  <UserPlus className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900 uppercase tracking-tighter">Manual Prospect Entry</h3>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">Adding to {division} pool</p>
                </div>
              </div>
              <button 
                onClick={() => setShowAddPlayerModal(false)}
                className="w-8 h-8 flex items-center justify-center text-slate-300 hover:text-slate-600 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="p-5 overflow-y-auto custom-scrollbar">
              <form 
                id="add-player-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  addManualPlayer({
                    name: fd.get('name') as string,
                    rating: parseInt(fd.get('rating') as string) || 50
                  });
                }}
                className="flex flex-col gap-5"
              >
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1.5 block">Player Name</label>
                    <input 
                      name="name" 
                      required 
                      autoFocus
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all shadow-inner" 
                      placeholder="e.g. Mike Trout"
                    />
                  </div>
                  
                  <div>
                    <label className="text-[10px] font-black uppercase text-slate-500 tracking-widest mb-1.5 block">Overall Rating (1-99)</label>
                    <input 
                      name="rating" 
                      type="number" 
                      min="1" 
                      max="99"
                      required
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white transition-all shadow-inner" 
                      placeholder="50"
                    />
                  </div>
                </div>
              </form>
            </div>
            
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex gap-3 shrink-0">
              <button 
                type="button"
                onClick={() => setShowAddPlayerModal(false)}
                className="flex-1 px-4 py-2 bg-white border border-slate-200 text-slate-600 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-slate-50 active:scale-95 transition-all shadow-sm"
              >
                Cancel
              </button>
              <button 
                type="submit"
                form="add-player-form"
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-blue-700 active:scale-95 transition-all shadow-lg shadow-blue-500/20"
              >
                Add Player
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
