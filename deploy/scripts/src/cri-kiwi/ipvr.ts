import { iterationsStarted, iterationsCompleted } from '../common/utils/custom_metric/counter'
import { type Options } from 'k6/options'
import {
  selectProfile,
  type ProfileList,
  describeProfile,
  createScenario,
  LoadProfile,
  createI3SpikeSignUpScenario,
  createI3SpikeSignInScenario,
  createI4PeakTestSignUpScenario,
  createI4PeakTestSignInScenario,
  createStressTestSignUpScenario,
  createStressTestSignInScenario,
  createSpikeTestSignUpScenario,
  createSpikeTestSignInScenario
} from '../common/utils/config/load-profiles'
import { AWSConfig, SQSClient } from '../common/utils/jslib/aws-sqs'
import {
  generateAuthRequest,
  generateF2FRequest,
  generateIPVRequest,
  generateDocumentUploadedRequest
} from './requestGenerator/ipvrReqGen'
import { type AssumeRoleOutput } from '../common/utils/aws/types'
import { uuidv4 } from '../common/utils/jslib/index'
import { getEnv } from '../common/utils/config/environment-variables'
import http, { type Response } from 'k6/http'
import { sleep } from 'k6'
import { timeGroup } from '../common/utils/request/timing'
import { getThresholds } from '../common/utils/config/thresholds'
import { isStatusCode200, pageContentCheck, isStatusCode302 } from '../common/utils/checks/assertions'

const profiles: ProfileList = {
  smoke: {
    ...createScenario('authEvent', LoadProfile.smoke),
    ...createScenario('allEvents', LoadProfile.smoke)
  },
  lowVolume: {
    ...createScenario('authEvent', LoadProfile.short, 30, 2),
    ...createScenario('allEvents', LoadProfile.short, 3, 2)
  },
  stress: {
    ...createScenario('authEvent', LoadProfile.full, 2000, 2),
    ...createScenario('allEvents', LoadProfile.full, 12, 2)
  },
  perf006Iteration2PeakTest: {
    authEvent: {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 100,
      maxVUs: 1000,
      stages: [
        { target: 11, duration: '6s' },
        { target: 11, duration: '30m' }
      ],
      exec: 'authEvent'
    },
    allEvents: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '10s',
      preAllocatedVUs: 100,
      maxVUs: 1000,
      stages: [
        { target: 3, duration: '4s' },
        { target: 3, duration: '30m' }
      ],
      exec: 'allEvents'
    }
  },
  spikeI2HighTraffic: {
    ...createScenario('authEvent', LoadProfile.spikeI2HighTraffic, 32),
    ...createScenario('allEvents', LoadProfile.spikeI2HighTraffic, 1)
  },
  perf006Iteration3PeakTest: {
    authEvent: {
      executor: 'ramping-arrival-rate',
      startRate: 2,
      timeUnit: '1s',
      preAllocatedVUs: 100,
      maxVUs: 1000,
      stages: [
        { target: 24, duration: '12s' },
        { target: 24, duration: '30m' }
      ],
      exec: 'authEvent'
    },
    allEvents: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '10s',
      preAllocatedVUs: 100,
      maxVUs: 1000,
      stages: [
        { target: 4, duration: '5s' },
        { target: 4, duration: '30m' }
      ],
      exec: 'allEvents'
    }
  },
  perf006Iteration3SpikeTest: {
    ...createI3SpikeSignUpScenario('allEvents', 12, 20, 13),
    ...createI3SpikeSignInScenario('authEvent', 71, 5, 7)
  },
  perf006Iteration4PeakTest: {
    ...createI4PeakTestSignUpScenario('allEvents', 12, 20, 13),
    ...createI4PeakTestSignInScenario('authEvent', 43, 5, 21)
  },
  perf006Iteration5SpikeTest: {
    ...createI3SpikeSignUpScenario('allEvents', 28, 20, 29),
    ...createI3SpikeSignInScenario('authEvent', 162, 5, 74)
  },
  perf006Iteration7PeakTest: {
    ...createI4PeakTestSignUpScenario('allEvents', 5, 20, 6),
    ...createI4PeakTestSignInScenario('authEvent', 71, 5, 33)
  },
  perf006Iteration8PeakTest: {
    ...createI4PeakTestSignUpScenario('allEvents', 4, 20, 5),
    ...createI4PeakTestSignInScenario('authEvent', 126, 5, 58)
  },
  perf006Iteration8SpikeTest: {
    ...createI3SpikeSignUpScenario('allEvents', 16, 20, 17),
    ...createI3SpikeSignInScenario('authEvent', 227, 5, 104)
  },
  perf006Iteration9StressTest: {
    ...createStressTestSignUpScenario('allEvents', 16, 20, 17, 33),
    ...createStressTestSignInScenario('authEvent', 250, 5, 115)
  },
  perf006Iteration10PeakTest: {
    ...createI4PeakTestSignUpScenario('allEvents', 5, 20, 6, 116),
    ...createI4PeakTestSignInScenario('authEvent', 267, 5, 122)
  },
  perf006Iteration10SpikeTest: {
    ...createSpikeTestSignUpScenario('allEvents', 24, 20, 25, 249),
    ...createSpikeTestSignInScenario('authEvent', 601, 5, 274)
  },
  perf006Iteration11PeakTest: {
    ...createI4PeakTestSignUpScenario('allEvents', 6, 20, 7, 179),
    ...createI4PeakTestSignInScenario('authEvent', 407, 5, 186)
  },
  perf006Iteration11SpikeTest: {
    ...createSpikeTestSignUpScenario('allEvents', 33, 20, 34, 522),
    ...createSpikeTestSignInScenario('authEvent', 1221, 5, 556)
  }
}

const loadProfile = selectProfile(profiles)
const groupMap = {
  authEvent: [],
  allEvents: ['B01_IPVRFE_01_LaunchFrontEndURL', 'B01_IPVRFE_02_SignIn_StubCall', 'B01_IPVRFE_03_Authorize']
} as const

export const options: Options = {
  scenarios: loadProfile.scenarios,
  thresholds: getThresholds(groupMap),
  tags: { name: '' }
}

export function setup(): void {
  describeProfile(loadProfile)
}

const env = {
  sqs_queue: getEnv('IDENTITY_KIWI_STUB_SQS'),
  ipvrfe_Url: getEnv('IDENTITY_KIWI_IPVRFE_URL'),
  oidcstub_password: getEnv('IDENTITY_KIWI_OIDCSTUB_PASSWORD')
}

const credentials = (JSON.parse(getEnv('EXECUTION_CREDENTIALS')) as AssumeRoleOutput).Credentials
const awsConfig = new AWSConfig({
  region: getEnv('AWS_REGION'),
  accessKeyId: credentials.AccessKeyId,
  secretAccessKey: credentials.SecretAccessKey,
  sessionToken: credentials.SessionToken
})

const sqs = new SQSClient(awsConfig)

export function authEvent(): void {
  const userID = `urn:fdc:gov.uk:2022:${uuidv4()}`
  const signinJourneyID = uuidv4()
  const authPayload = generateAuthRequest(userID, signinJourneyID)
  const authEventMessage = JSON.stringify(authPayload)
  iterationsStarted.add(1)
  sqs.sendMessage(env.sqs_queue, authEventMessage)
  iterationsCompleted.add(1)
}

export function allEvents(): void {
  const userID = `urn:fdc:gov.uk:2022:${uuidv4()}`
  const signinJourneyID = uuidv4()
  const authPayload = generateAuthRequest(userID, signinJourneyID)
  const f2fPayload = generateF2FRequest(userID, signinJourneyID)
  const docUploadPayload = generateDocumentUploadedRequest(userID)
  const ipvPayload = generateIPVRequest(userID, signinJourneyID)
  iterationsStarted.add(1)
  sqs.sendMessage(env.sqs_queue, JSON.stringify(authPayload))
  sleep(5)
  sqs.sendMessage(env.sqs_queue, JSON.stringify(f2fPayload))
  sleep(5)
  sqs.sendMessage(env.sqs_queue, JSON.stringify(docUploadPayload))
  sleep(5)
  sqs.sendMessage(env.sqs_queue, JSON.stringify(ipvPayload))

  const groups = groupMap.allEvents
  let res: Response

  //B01_IPVRFE_01_LaunchFrontEndURL
  res = timeGroup(groups[0], () => http.get(env.ipvrfe_Url), {
    isStatusCode200,
    ...pageContentCheck('Sign-in')
  })

  //B01_IPVRFE_02_SignIn
  res = timeGroup(
    groups[1],
    () =>
      res.submitForm({
        fields: {
          login: `${userID}@example.com`,
          password: env.oidcstub_password
        },
        submitSelector: '[type="submit"]'
      }),
    { isStatusCode200, ...pageContentCheck('Continue') }
  )

  //B01_IPVRFE_03_Authorize
  res = timeGroup(
    groups[2],
    () =>
      res.submitForm({
        submitSelector: '.login.login-submit',
        params: { redirects: 2 }
      }),
    { isStatusCode302 }
  )
  iterationsCompleted.add(1)
}
