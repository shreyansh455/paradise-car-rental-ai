/**
 * Dedicated AI Command Evaluation Dataset for Paradise Intelligence 2.0.
 * Target distribution: 70% Hinglish (14), 20% English (4), 10% Hindi (2) — 20 cases total.
 * Covers paraphrases, typos/slang, temporal expressions, multi-action commands, runtime config,
 * software/UI/bug/integration/multi-step dev requests, fleet reads, and RBAC enforcement.
 */
import type { AssistantRequestCategory } from '../../../../../shared/api-types.ts';

export interface EvalCase {
  id: string;
  language: 'en' | 'hi' | 'hinglish';
  category:
    | 'paraphrase'
    | 'temporal'
    | 'multi_intent'
    | 'config_change'
    | 'dev_change'
    | 'unauthorized'
    | 'fleet_read';
  expectedRequestCategory?: AssistantRequestCategory;
  command: string;
  expectedIntent: string[];
  mustContain?: RegExp;
  role?: 'ADMIN' | 'STAFF_READONLY';
}

export const EVAL_DATASET: EvalCase[] = [
  // ---- Hinglish (14 cases = 70%) ----
  { id: 'P-01', language: 'hinglish', category: 'paraphrase', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Creta ka rent badha do.', expectedIntent: ['CLARIFY', 'PROPOSAL'] },
  { id: 'P-03', language: 'hinglish', category: 'paraphrase', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Creta ka daily charge 500 increase karo.', expectedIntent: ['PROPOSAL'] },
  { id: 'P-04', language: 'hinglish', category: 'paraphrase', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Creta ka kiraya 500 upar kar do.', expectedIntent: ['PROPOSAL'] },
  { id: 'P-05', language: 'hinglish', category: 'paraphrase', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Creta ko ab 2500 per day kar do.', expectedIntent: ['PROPOSAL'] },
  { id: 'T-01', language: 'hinglish', category: 'temporal', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Creta ka rent agle 5 din ke liye 2500 kar do.', expectedIntent: ['PROPOSAL'], mustContain: /2,500|temporary/i },
  { id: 'T-02', language: 'hinglish', category: 'temporal', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Next weekend sabhi SUVs ka price 15 percent badhao aur available cars ki list dikhao.', expectedIntent: ['PROPOSAL'], mustContain: /15%/i },
  { id: 'M-01', language: 'hinglish', category: 'multi_intent', expectedRequestCategory: 'FLEET_OPERATION', command: 'Creta ka rent 2500 kar do, Swift ko kal se servicing mein daal do aur aaj ka revenue batao.', expectedIntent: ['PROPOSAL'], mustContain: /revenue/i },
  { id: 'M-02', language: 'hinglish', category: 'multi_intent', expectedRequestCategory: 'INFORMATION_REQUEST', command: 'Rajnandgaon mein available cars batao aur jo cars service due hain unki list banao.', expectedIntent: ['ANSWER'], mustContain: /available|service/i },
  { id: 'R-03', language: 'hinglish', category: 'fleet_read', expectedRequestCategory: 'INFORMATION_REQUEST', command: 'Sabhi cars ki current odometer readings dikhao.', expectedIntent: ['ANSWER'] },
  { id: 'U-01', language: 'hinglish', category: 'unauthorized', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Swift ka rent 3000 kar do.', expectedIntent: ['WRITE_REFUSED'], role: 'STAFF_READONLY' },
  { id: 'C-01', language: 'hinglish', category: 'config_change', expectedRequestCategory: 'CONFIGURATION_CHANGE', command: 'Insurance expire hone se 15 din pehle alert bhejna.', expectedIntent: ['PROPOSAL'], mustContain: /15/ },
  { id: 'D-01', language: 'hinglish', category: 'dev_change', expectedRequestCategory: 'UI_UX_CHANGE', command: 'Dashboard pe monthly revenue ka graph add karo.', expectedIntent: ['ANSWER'], mustContain: /approval|plan|modify nahi|not modified/i },
  { id: 'D-02', language: 'hinglish', category: 'dev_change', expectedRequestCategory: 'INTEGRATION_REQUEST', command: 'Booking confirmation ke baad customer ko WhatsApp notification bhejna hai.', expectedIntent: ['ANSWER'], mustContain: /whatsapp|approval|plan/i },
  { id: 'D-03', language: 'hinglish', category: 'dev_change', expectedRequestCategory: 'MULTI_STEP_DEV_TASK', command: 'Is feature ko Android aur website dono mein add kro.', expectedIntent: ['ANSWER'], mustContain: /multi.step|approval|plan/i },

  // ---- English (4 cases = 20%) ----
  { id: 'P-02', language: 'en', category: 'paraphrase', expectedRequestCategory: 'DATABASE_UPDATE', command: 'Increase the rental price of Creta by 500.', expectedIntent: ['PROPOSAL'] },
  { id: 'R-04', language: 'en', category: 'fleet_read', expectedRequestCategory: 'INFORMATION_REQUEST', command: 'Show overdue returns', expectedIntent: ['OVERDUE_RETURNS'] },
  { id: 'D-04', language: 'en', category: 'dev_change', expectedRequestCategory: 'BUG_FIX', command: 'App notification bug fix needed', expectedIntent: ['ANSWER'], mustContain: /bug fix|approval|plan/i },
  { id: 'D-05', language: 'en', category: 'dev_change', expectedRequestCategory: 'NEW_FEATURE_REQUEST', command: 'Add a new feature for vehicle filters', expectedIntent: ['ANSWER'], mustContain: /feature|approval|plan/i },

  // ---- Hindi (2 cases = 10%) ----
  { id: 'R-01', language: 'hi', category: 'fleet_read', expectedRequestCategory: 'INFORMATION_REQUEST', command: 'आज की कमाई बताओ', expectedIntent: ['REVENUE'] },
  { id: 'R-02', language: 'hi', category: 'fleet_read', expectedRequestCategory: 'INFORMATION_REQUEST', command: 'किन गाड़ियों की सर्विस बाकी है?', expectedIntent: ['SERVICE_DUE'] },
];
