import cases from '../benchmark/privacy-cases.json' with { type: 'json' };
import { verifyPrivacyTask } from './contact-task.js';
import { runTaskSuite } from './run-task-suite.js';

runTaskSuite('controlled-privacy-discovery', cases, verifyPrivacyTask, '/legal/privacy');
