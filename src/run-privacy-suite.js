import cases from '../benchmark/privacy-cases.json' with { type: 'json' };
import { verifyPrivacyTask } from './contact-task.js';
import { runLinkSuite } from './run-link-suite.js';

runLinkSuite('controlled-privacy-discovery', cases, verifyPrivacyTask, '/legal/privacy');
