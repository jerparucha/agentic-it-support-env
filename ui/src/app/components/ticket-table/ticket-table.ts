import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { RetriageButton } from '../retriage-button/retriage-button';
import { CaseService } from '../../services/case-service';

@Component({
  selector: 'app-ticket-table',
  imports: [RetriageButton],
  templateUrl: './ticket-table.html',
  styleUrl: './ticket-table.css',
})
export class TicketTable implements OnInit {

  cases: any[] = [];
  results: Record<string, string> = {};

  onRetriageResult(ticketId: string, message: string) {
    this.results[ticketId] = message;
  }


  constructor(private caseService: CaseService, private changeDetectorRef: ChangeDetectorRef) {}
  
  ngOnInit() {
    this.caseService.getCases().subscribe((cases) => {
      this.cases = (cases as any).list;
      console.log(this.cases);
      this.changeDetectorRef.detectChanges(); 
    });
  }
}

