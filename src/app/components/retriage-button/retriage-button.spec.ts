import { ComponentFixture, TestBed } from '@angular/core/testing';

import { RetriageButton } from './retriage-button';

describe('RetriageButton', () => {
  let component: RetriageButton;
  let fixture: ComponentFixture<RetriageButton>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RetriageButton],
    }).compileComponents();

    fixture = TestBed.createComponent(RetriageButton);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
