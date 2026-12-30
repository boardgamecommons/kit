import { createContext, useContext } from 'react';

export const OwnPage = createContext(false);

export function useLessonHome(linkToken: string) {
  return '/g/' + linkToken + (useContext(OwnPage) ? '?local' : '');
}
