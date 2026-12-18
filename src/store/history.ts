import {
  fetchClipHistory,
  fetchRecordStats,
  fetchSessionHistory,
  fetchSessionRecap,
} from "../api/endpoints";

/** Read-only history transport behind the store boundary. */
export const fetchServerClipHistory = fetchClipHistory;
export const fetchServerSessionHistory = fetchSessionHistory;
export const fetchServerSessionRecap = fetchSessionRecap;
export const fetchServerRecordStats = fetchRecordStats;
