import { Component, Input } from '@angular/core';
import { RetriageWebhook } from '../../services/retriage-webhook';

@Component({
  selector: 'app-retriage-button',
  imports: [],
  templateUrl: './retriage-button.html',
  styleUrls: ['./retriage-button.css'],
})
export class RetriageButton {

  @Input() ticketId: string = '';
  constructor(private retriageWebhook: RetriageWebhook) {}

  onRetriage() {
    this.retriageWebhook.postRetriage(this.ticketId).subscribe({
      next: response => {
        console.log('Retriage successful', response);
      },
      error: error => {
        console.error('Retriage failed', error);
      }
    });
  }
}



