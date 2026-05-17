import { TestBed } from '@angular/core/testing';

import { RetriageWebhook } from './retriage-webhook';

describe('RetriageWebhook', () => {
  let service: RetriageWebhook;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(RetriageWebhook);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
