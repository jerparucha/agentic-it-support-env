import { Component, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Navbar } from './components/navbar/navbar';
import { TicketTable } from './components/ticket-table/ticket-table';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Navbar, TicketTable],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly title = signal('it-support-portal');
}
