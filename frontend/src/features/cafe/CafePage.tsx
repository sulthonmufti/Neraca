import { useState } from 'react';
import { ChefHat, SlidersHorizontal } from 'lucide-react';
import { CafeModifierPage } from './CafeModifierPage';
import { CafeRecipeTab } from './CafeRecipeTab';

type CafeTab = 'modifiers' | 'recipes';

export function CafePage() {
  const [activeTab, setActiveTab] = useState<CafeTab>('modifiers');

  return (
    <div className="space-y-5 pb-8">
      <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-2xl w-fit shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
        <button
          type="button"
          onClick={() => setActiveTab('modifiers')}
          className={`px-4 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
            activeTab === 'modifiers'
              ? 'bg-[#1c1c1e] text-white'
              : 'text-slate-600 hover:text-[#1c1c1e]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          Modifier Menu
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('recipes')}
          className={`px-4 h-9 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
            activeTab === 'recipes'
              ? 'bg-[#1c1c1e] text-white'
              : 'text-slate-600 hover:text-[#1c1c1e]'
          }`}
        >
          <ChefHat className="w-3.5 h-3.5" />
          Resep Bahan Baku (BOM)
        </button>
      </div>

      {activeTab === 'modifiers' ? (
        <CafeModifierPage />
      ) : (
        <div className="bg-white rounded-[24px] p-5 shadow-[0_4px_24px_rgba(20,20,40,0.03)]">
          <CafeRecipeTab />
        </div>
      )}
    </div>
  );
}