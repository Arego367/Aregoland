import { callScenario } from '@/app/lib/testmode/scenario-shared';

export default callScenario('accept', 'audio', {
  title: 'Partner anrufen – er nimmt an',
  steps: {
    partner: 'Partner wählen',
    announce: 'Anruf ankündigen',
    call: 'Anrufen',
    rung: 'Anruf-Push vom Server angenommen',
    talked: 'Gespräch kommt zustande',
    path: 'Anruf startet über den Relay, Direktweg wird im Gespräch gesucht',
  },
});
