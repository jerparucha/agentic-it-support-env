import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';
import { HttpClient } from '@angular/common/http';

@Injectable({
  providedIn: 'root',
})
export class RetriageWebhook {

  constructor(private http: HttpClient) {}

  postRetriage(caseId: string) {
    const payload = {
      caseId: caseId
    };

    return this.http.post(environment.RETRIAGE_WEBHOOK_TEST, payload, {
      headers: {
        'x-api-key': environment.apiKey
      }
    });
  }
}
