import { callScenario } from '@/app/lib/testmode/scenario-shared';

export default callScenario('reject', 'audio', {
  title: 'Partner anrufen – er lehnt ab',
  steps: {
    partner: 'Partner wählen',
    announce: 'Anruf ankündigen',
    call: 'Anrufen',
    rung: 'Anruf-Push vom Server angenommen',
    declined: 'Partner lehnt ab',
  },
});
