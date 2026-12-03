import { useProbe } from '../../../src/core/doctor/probe.js';
import { type FakeMachine, fakeProbe } from '../../core/fake-probe.js';

/*
 * With MYCS_TEST_MACHINE set to a FakeMachine as JSON, the test bundle reads that machine instead
 * of the one the tests run on (its programs and model caches), so a test of what mycs tools and
 * mycs workflow show call ready gets the same answer on every machine. The environment stays the
 * real one, so the studio home of the test applies.
 */
const machine = process.env['MYCS_TEST_MACHINE'];
if (machine !== undefined && machine !== '') {
  const described = JSON.parse(machine) as FakeMachine;
  useProbe(() => fakeProbe({ ...described, env: process.env }));
}
