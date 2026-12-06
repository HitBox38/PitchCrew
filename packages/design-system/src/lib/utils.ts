import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => {
  return mergeClasses(clsx(inputs));
};

// Keep custom typography/shadow tokens distinct from text/shadow color utilities.
export const themeMergeTokens = Object.freeze({
  text: ['body', 'label', 'caption', 'note', 'detail', 'section', 'prose', 'title'],
  shadow: ['clay', 'clay-hover', 'sunken', 'glaze', 'switch-thumb', 'sheet', 'pop'],
  ease: ['material', 'drawer'],
});

const mergeClasses = extendTailwindMerge({
  extend: {
    theme: {
      text: [...themeMergeTokens.text],
      shadow: [...themeMergeTokens.shadow],
      ease: [...themeMergeTokens.ease],
    },
  },
});
