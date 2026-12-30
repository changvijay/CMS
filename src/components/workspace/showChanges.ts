import { createContext, useContext } from 'react';

/** Whether numbers show how they went up or down against the period before. An agency's admin decides it for each client. */
export const ShowChanges = createContext(true);
export const useShowChanges = () => useContext(ShowChanges);
