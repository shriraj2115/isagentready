import cases from '../benchmark/contact-cases.json' with { type: 'json' };
import { verifyContactTask } from './contact-task.js';

import { runLinkSuite } from './run-link-suite.js';

runLinkSuite('controlled-contact-discovery', cases, verifyContactTask, '/support/contact');
