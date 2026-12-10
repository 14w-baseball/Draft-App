import { createContext } from 'react';

/**
 * The spot in the division tab row where a page can put its own buttons (M): the Draft board
 * puts Undo last pick, Export and Team names there. Null outside the app shell (tests, previews),
 * where the page shows those buttons in its own header instead.
 */
export const TabRowSlotContext = createContext<HTMLElement | null>(null);
