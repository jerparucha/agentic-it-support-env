import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../environments/environment';

@Injectable({
  providedIn: 'root',
})
export class CaseService {
  constructor(private http: HttpClient) {}

  getCases() {  
    return this.http.get(`/api/v1/Case`, {
      headers: {
        'x-api-key': environment.apiKey
      }
    });
  }
}
