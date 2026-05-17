import { Component, Input, Output, EventEmitter, ChangeDetectorRef } from '@angular/core';
import { RetriageWebhook } from '../../services/retriage-webhook';


@Component({
  selector: 'app-retriage-button',
  imports: [],
  templateUrl: './retriage-button.html',
  styleUrls: ['./retriage-button.css'],
})
export class RetriageButton {

  @Input() ticketId: string = '';
  @Output() retriageResult = new EventEmitter<string>();

  constructor(private retriageWebhook: RetriageWebhook, private cdr: ChangeDetectorRef) {}

  loading = false;
  private timeoutRef: any;

  onRetriage() {
    this.loading = true;

    this.timeoutRef = setTimeout(() => {
      this.loading = false;
      this.retriageResult.emit('Failed to queue retriage.');
      this.cdr.detectChanges();
    }, 5000);

    this.retriageWebhook.postRetriage(this.ticketId).subscribe({
      next: response => {
        clearTimeout(this.timeoutRef);
        console.log('Retriage successful', response);
        this.loading = false;
        this.retriageResult.emit('Retriage queued successfully.');
        this.cdr.detectChanges();
      },
      error: error => {
        clearTimeout(this.timeoutRef);
        console.error('Retriage failed', error);
        this.loading = false;
        this.retriageResult.emit('Failed to queue retriage.');
        this.cdr.detectChanges();
      }
    });
  }
}



