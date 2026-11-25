import cases from '../benchmark/contact-cases.json' with { type: 'json' };
import { verifyContactTask } from './contact-task.js';

import { runTaskSuite } from './run-task-suite.js';

runTaskSuite('controlled-contact-discovery', cases, verifyContactTask, '/support/contact');
